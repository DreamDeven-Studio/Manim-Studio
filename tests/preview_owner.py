"""The Rust test observes EOF on a paused worker's output after its parent exits."""
import os
import subprocess
import sys
import time

if len(sys.argv) == 1:
    read_fd, write_fd = os.pipe()
    env = dict(os.environ, STUDIO_EMBEDDED="1", MANIM_STUDIO_EDITOR_PID=str(os.getpid()))
    subprocess.Popen([sys.executable, __file__, str(write_fd)], env=env,
                     pass_fds=(write_fd,), stdin=subprocess.DEVNULL)
    os.close(write_fd)
    # Exit abruptly only after the child installed its idle preview bridge.
    ok = os.read(read_fd, 1)
    os._exit(0 if ok == b"1" else 2)

from mac_preview import PreviewBridge

bridge = PreviewBridge(1, "idle")
print("ready", flush=True)
os.write(int(sys.argv[1]), b"1")
time.sleep(5)
print("renderer did not exit when its parent disappeared", flush=True)
