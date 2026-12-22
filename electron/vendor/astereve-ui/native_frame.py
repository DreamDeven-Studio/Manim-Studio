"""Request the OS frame used by Manim; never simulate it with CSS or clipping masks."""
import ctypes
import json
import sys

def apply_native_frame(hwnd, preference=2):
    if sys.platform != 'win32':
        return {'supported': False}
    from ctypes import wintypes
    dwm = ctypes.WinDLL('dwmapi')
    dwm.DwmSetWindowAttribute.argtypes = [wintypes.HWND,wintypes.DWORD,ctypes.c_void_p,wintypes.DWORD]
    dwm.DwmSetWindowAttribute.restype = ctypes.c_long
    value = ctypes.c_int(preference)
    result = dwm.DwmSetWindowAttribute(wintypes.HWND(int(hwnd)),33,ctypes.byref(value),ctypes.sizeof(value))
    return {'supported':result == 0,'hresult':result,'cornerPreference':preference}

if __name__ == '__main__':
    print(json.dumps(apply_native_frame(int(sys.argv[1]),int(sys.argv[2]) if len(sys.argv)>2 else 2)))
