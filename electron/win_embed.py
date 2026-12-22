"""Small Win32 bridge used to host ManimGL inside the Electron window."""

from __future__ import annotations

import argparse
import ctypes
import json
import os
import sys
import threading
import time
from ctypes import wintypes


user32 = ctypes.windll.user32
dwmapi = ctypes.windll.dwmapi
gdi32 = ctypes.windll.gdi32

try:
    user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
except Exception:
    pass

GWL_STYLE = -16
GWLP_HWNDPARENT = -8
WS_CHILD = 0x40000000
WS_CLIPCHILDREN = 0x02000000
WS_CLIPSIBLINGS = 0x04000000
WS_POPUP = 0x80000000
WS_CAPTION = 0x00C00000
WS_THICKFRAME = 0x00040000
WS_MINIMIZEBOX = 0x00020000
WS_MAXIMIZEBOX = 0x00010000
WS_SYSMENU = 0x00080000
SWP_NOACTIVATE = 0x0010
SWP_NOZORDER = 0x0004
SWP_NOOWNERZORDER = 0x0200
SWP_NOSENDCHANGING = 0x0400
SWP_ASYNCWINDOWPOS = 0x4000
SWP_FRAMECHANGED = 0x0020
SWP_SHOWWINDOW = 0x0040
SW_HIDE = 0
SW_SHOW = 5
TH32CS_SNAPPROCESS = 0x00000002
PROCESS_SUSPEND_RESUME = 0x0800
KEYEVENTF_KEYUP = 0x0002
VK_SHIFT = 0x10


class PROCESSENTRY32W(ctypes.Structure):
    _fields_ = [
        ("dwSize", wintypes.DWORD),
        ("cntUsage", wintypes.DWORD),
        ("th32ProcessID", wintypes.DWORD),
        ("th32DefaultHeapID", ctypes.c_size_t),
        ("th32ModuleID", wintypes.DWORD),
        ("cntThreads", wintypes.DWORD),
        ("th32ParentProcessID", wintypes.DWORD),
        ("pcPriClassBase", wintypes.LONG),
        ("dwFlags", wintypes.DWORD),
        ("szExeFile", wintypes.WCHAR * 260),
    ]


if ctypes.sizeof(ctypes.c_void_p) == 8:
    get_window_long = user32.GetWindowLongPtrW
    set_window_long = user32.SetWindowLongPtrW
else:
    get_window_long = user32.GetWindowLongW
    set_window_long = user32.SetWindowLongW

get_window_long.restype = ctypes.c_ssize_t
set_window_long.restype = ctypes.c_ssize_t
user32.SetParent.restype = wintypes.HWND
user32.GetParent.restype = wintypes.HWND


def descendant_pids(root_pid: int) -> set[int]:
    snapshot = ctypes.windll.kernel32.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
    parents: dict[int, int] = {}
    entry = PROCESSENTRY32W()
    entry.dwSize = ctypes.sizeof(entry)
    if ctypes.windll.kernel32.Process32FirstW(snapshot, ctypes.byref(entry)):
        while True:
            parents[int(entry.th32ProcessID)] = int(entry.th32ParentProcessID)
            if not ctypes.windll.kernel32.Process32NextW(snapshot, ctypes.byref(entry)):
                break
    ctypes.windll.kernel32.CloseHandle(snapshot)
    result = {root_pid}
    changed = True
    while changed:
        changed = False
        for pid, parent in parents.items():
            if parent in result and pid not in result:
                result.add(pid)
                changed = True
    return result


def find_scene_window(root_pid: int, timeout: float = 15.0) -> int:
    deadline = time.time() + timeout
    while time.time() < deadline:
        pids = descendant_pids(root_pid)
        candidates: list[tuple[int, int]] = []

        @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        def callback(hwnd: int, _lparam: int) -> bool:
            pid = wintypes.DWORD()
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            if int(pid.value) not in pids:
                return True
            rect = wintypes.RECT()
            user32.GetWindowRect(hwnd, ctypes.byref(rect))
            area = max(0, rect.right - rect.left) * max(0, rect.bottom - rect.top)
            class_name = ctypes.create_unicode_buffer(256)
            title = ctypes.create_unicode_buffer(256)
            user32.GetClassNameW(hwnd, class_name, 256)
            user32.GetWindowTextW(hwnd, title, 256)
            if area > 40_000 and title.value and class_name.value.startswith("GenericAppClass"):
                candidates.append((area, int(hwnd)))
            return True

        user32.EnumWindows(callback, 0)
        if candidates:
            return max(candidates)[1]
        time.sleep(0.12)
    raise TimeoutError("没有找到 ManimGL 的原生窗口")


def find_render_child(outer_hwnd: int) -> int | None:
    candidates: list[tuple[int, int]] = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def callback(hwnd: int, _lparam: int) -> bool:
        rect = wintypes.RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(rect))
        area = max(0, rect.right - rect.left) * max(0, rect.bottom - rect.top)
        if area > 10_000:
            candidates.append((area, int(hwnd)))
        return True

    user32.EnumChildWindows(outer_hwnd, callback, 0)
    return max(candidates)[1] if candidates else None


def set_rounded_region(hwnd: int, width: int, height: int, radius: int) -> None:
    region = gdi32.CreateRoundRectRgn(0, 0, width + 1, height + 1, radius, radius)
    if region:
        user32.SetWindowRgn(hwnd, region, True)


def client_to_screen(parent: int, x: int, y: int) -> tuple[int, int]:
    point = wintypes.POINT(x, y)
    if not user32.ClientToScreen(parent, ctypes.byref(point)):
        raise ctypes.WinError()
    return int(point.x), int(point.y)


def scale_geometry(parent: int, x: int, y: int, width: int, height: int, radius: int) -> tuple[int, int, int, int, int]:
    try:
        dpi = int(user32.GetDpiForWindow(parent)) or 96
    except Exception:
        dpi = 96
    scale = dpi / 96.0
    return (
        round(x * scale),
        round(y * scale),
        max(1, round(width * scale)),
        max(1, round(height * scale)),
        max(1, round(radius * scale)),
    )


def window_dpi(hwnd: int) -> int:
    try:
        return int(user32.GetDpiForWindow(hwnd)) or 96
    except Exception:
        return 96


def move_window(hwnd: int, parent: int, x: int, y: int, width: int, height: int, radius: int) -> None:
    x, y, width, height, radius = scale_geometry(parent, x, y, width, height, radius)
    screen_x, screen_y = client_to_screen(parent, x, y)
    user32.SetWindowPos(
        hwnd, 0, screen_x, screen_y, width, height,
        SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOOWNERZORDER |
        SWP_NOSENDCHANGING | SWP_ASYNCWINDOWPOS,
    )
    set_rounded_region(hwnd, width, height, radius)


def embed(pid: int, parent: int, x: int, y: int, width: int, height: int, radius: int) -> int:
    outer_hwnd = find_scene_window(pid)
    parent_style = int(get_window_long(parent, GWL_STYLE))
    set_window_long(parent, GWL_STYLE, parent_style | WS_CLIPCHILDREN | WS_CLIPSIBLINGS)
    hwnd = outer_hwnd
    style = int(get_window_long(hwnd, GWL_STYLE))
    # Pyglet/ManimGL must remain a top-level OpenGL window. Reparenting it with
    # WS_CHILD stops its render and input event loop on Windows. Making it an
    # owned popup preserves interaction while keeping it grouped with the host.
    style &= ~(WS_CHILD | WS_CAPTION | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU)
    style |= WS_POPUP | WS_CLIPSIBLINGS
    set_window_long(hwnd, GWL_STYLE, style)
    set_window_long(hwnd, GWLP_HWNDPARENT, parent)
    # The caption style stays removed, so this is not visible to the user.
    # A stable native title lets Windows accessibility/testing tools address
    # the OpenGL popup directly instead of rejecting input because its owner is
    # Electron while its actual process is python.exe.
    # Scene construction may occupy the target thread for several seconds.
    # Never synchronously wait for its message pump just to name/place it.
    title_result = ctypes.c_size_t()
    user32.SendMessageTimeoutW(hwnd, 0x000C, 0, ctypes.c_wchar_p("Manim Studio Preview"), 0x0002, 200, ctypes.byref(title_result))
    x, y, width, height, radius = scale_geometry(parent, x, y, width, height, radius)
    screen_x, screen_y = client_to_screen(parent, x, y)
    user32.SetWindowPos(hwnd, 0, screen_x, screen_y, width, height,
                        SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_NOSENDCHANGING | SWP_ASYNCWINDOWPOS)
    set_rounded_region(hwnd, width, height, radius)
    return hwnd


def track_window(hwnd: int, parent: int) -> None:
    """Keep an owned OpenGL popup aligned without spawning a process per move."""
    geometry: list[int] | None = None
    geometry_lock = threading.Lock()
    stopped = threading.Event()

    def read_geometry() -> None:
        nonlocal geometry
        try:
            for line in sys.stdin:
                try:
                    value = json.loads(line)
                    next_geometry = [int(value[key]) for key in ("x", "y", "width", "height", "radius")]
                    with geometry_lock:
                        geometry = next_geometry
                except Exception:
                    continue
        finally:
            stopped.set()

    threading.Thread(target=read_geometry, daemon=True).start()
    previous_position: tuple[int, int, int, int] | None = None
    previous_size: tuple[int, int, int] | None = None
    pending_region: tuple[int, int, int] | None = None
    region_changed_at = 0.0
    while not stopped.is_set() and user32.IsWindow(hwnd) and user32.IsWindow(parent):
        with geometry_lock:
            current = list(geometry) if geometry else None
        if current:
            x, y, width, height, radius = scale_geometry(parent, *current)
            screen_x, screen_y = client_to_screen(parent, x, y)
            position = (screen_x, screen_y, width, height)
            actual = wintypes.RECT()
            read_ok = user32.GetWindowRect(hwnd, ctypes.byref(actual))
            actual_position = (actual.left, actual.top, actual.right - actual.left, actual.bottom - actual.top)
            if position != previous_position or (read_ok and actual_position != position):
                user32.SetWindowPos(
                    hwnd, 0, screen_x, screen_y, width, height,
                    SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOOWNERZORDER |
                    SWP_NOSENDCHANGING | SWP_ASYNCWINDOWPOS,
                )
                previous_position = position
            size = (width, height, radius)
            if size != previous_size:
                previous_size = size
                pending_region = size
                region_changed_at = time.monotonic()
            # Rebuilding a Win32 region for every pixel of a live resize makes
            # the OpenGL surface flash. Apply the final rounded shape only after
            # geometry has been stable for a short moment.
            if pending_region and time.monotonic() - region_changed_at >= 0.12:
                set_rounded_region(hwnd, *pending_region)
                pending_region = None
        # Keep the independently rendered OpenGL surface visually locked to the
        # Electron host even during fast Windows resize/move gestures.
        stopped.wait(1 / 60)


def copy_camera_position(hwnd: int) -> None:
    user32.SetForegroundWindow(hwnd)
    user32.SetFocus(hwnd)
    time.sleep(0.05)
    user32.keybd_event(VK_SHIFT, 0, 0, 0)
    user32.keybd_event(ord("D"), 0, 0, 0)
    user32.keybd_event(ord("D"), 0, KEYEVENTF_KEYUP, 0)
    user32.keybd_event(VK_SHIFT, 0, KEYEVENTF_KEYUP, 0)


def set_window_owner(hwnd: int, owner: int) -> None:
    set_window_long(hwnd, GWLP_HWNDPARENT, owner)
    user32.SetWindowPos(hwnd, 0, 0, 0, 0, 0, 0x0001 | 0x0002 | SWP_NOACTIVATE | SWP_SHOWWINDOW)


def capture(left: int, top: int, width: int, height: int, output: str) -> None:
    from PIL import ImageGrab

    image = ImageGrab.grab(
        bbox=(left, top, left + max(1, width), top + max(1, height)),
        all_screens=True,
    )
    os.makedirs(os.path.dirname(output), exist_ok=True)
    image.save(output, "PNG")


def describe_windows(root_pid: int) -> list[dict[str, object]]:
    pids = descendant_pids(root_pid)
    result: list[dict[str, object]] = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def callback(hwnd: int, _lparam: int) -> bool:
        pid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if int(pid.value) not in pids:
            return True
        rect = wintypes.RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(rect))
        title = ctypes.create_unicode_buffer(256)
        class_name = ctypes.create_unicode_buffer(256)
        user32.GetWindowTextW(hwnd, title, 256)
        user32.GetClassNameW(hwnd, class_name, 256)
        result.append({
            "hwnd": int(hwnd),
            "pid": int(pid.value),
            "visible": bool(user32.IsWindowVisible(hwnd)),
            "title": title.value,
            "class": class_name.value,
            "rect": [rect.left, rect.top, rect.right, rect.bottom],
        })
        return True

    user32.EnumWindows(callback, 0)
    return result


def set_process_suspended(pid: int, suspended: bool) -> None:
    handle = ctypes.windll.kernel32.OpenProcess(PROCESS_SUSPEND_RESUME, False, pid)
    if not handle:
        raise ctypes.WinError()
    try:
        operation = ctypes.windll.ntdll.NtSuspendProcess if suspended else ctypes.windll.ntdll.NtResumeProcess
        status = operation(handle)
        if status != 0:
            raise OSError(status, "暂停进程失败" if suspended else "继续进程失败")
    finally:
        ctypes.windll.kernel32.CloseHandle(handle)


def main() -> None:
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="command", required=True)

    embed_parser = sub.add_parser("embed")
    for name in ("pid", "parent", "x", "y", "width", "height", "radius"):
        embed_parser.add_argument(name, type=int)

    move_parser = sub.add_parser("move")
    for name in ("hwnd", "parent", "x", "y", "width", "height", "radius"):
        move_parser.add_argument(name, type=int)

    track_parser = sub.add_parser("track")
    track_parser.add_argument("hwnd", type=int)
    track_parser.add_argument("parent", type=int)

    camera_parser = sub.add_parser("copy-camera")
    camera_parser.add_argument("hwnd", type=int)

    show_parser = sub.add_parser("show")
    show_parser.add_argument("hwnd", type=int)
    show_parser.add_argument("visible", type=int)

    square_parser = sub.add_parser("square")
    square_parser.add_argument("hwnd", type=int)
    round_parser = sub.add_parser("round")
    round_parser.add_argument("hwnd", type=int)

    owner_parser = sub.add_parser("owner")
    owner_parser.add_argument("hwnd", type=int)
    owner_parser.add_argument("owner", type=int)

    capture_parser = sub.add_parser("capture")
    for name in ("left", "top", "width", "height"):
        capture_parser.add_argument(name, type=int)
    capture_parser.add_argument("output")

    windows_parser = sub.add_parser("windows")
    windows_parser.add_argument("pid", type=int)

    suspend_parser = sub.add_parser("suspend")
    suspend_parser.add_argument("pid", type=int)

    resume_parser = sub.add_parser("resume")
    resume_parser.add_argument("pid", type=int)

    args = parser.parse_args()
    if args.command == "embed":
        hwnd = embed(args.pid, args.parent, args.x, args.y, args.width, args.height, args.radius)
        print(json.dumps({
            "ok": True,
            "hwnd": hwnd,
            "parent": int(user32.GetParent(hwnd) or 0),
            "visible": bool(user32.IsWindowVisible(hwnd)),
            "dpi": window_dpi(args.parent),
            "width": scale_geometry(args.parent, args.x, args.y, args.width, args.height, args.radius)[2],
            "height": scale_geometry(args.parent, args.x, args.y, args.width, args.height, args.radius)[3],
        }))
    elif args.command == "move":
        move_window(args.hwnd, args.parent, args.x, args.y, args.width, args.height, args.radius)
    elif args.command == "track":
        track_window(args.hwnd, args.parent)
    elif args.command == "copy-camera":
        copy_camera_position(args.hwnd)
    elif args.command == "show":
        user32.ShowWindow(args.hwnd, SW_SHOW if args.visible else SW_HIDE)
    elif args.command in {"round", "square"}:
        preference = ctypes.c_int(1 if args.command == "square" else 2)
        dwmapi.DwmSetWindowAttribute(args.hwnd, 33, ctypes.byref(preference), ctypes.sizeof(preference))
    elif args.command == "owner":
        set_window_owner(args.hwnd, args.owner)
    elif args.command == "capture":
        capture(args.left, args.top, args.width, args.height, args.output)
    elif args.command == "windows":
        print(json.dumps(describe_windows(args.pid), ensure_ascii=False))
    elif args.command == "suspend":
        set_process_suspended(args.pid, True)
    elif args.command == "resume":
        set_process_suspended(args.pid, False)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(json.dumps({"ok": False, "error": str(error)}))
        sys.exit(1)
