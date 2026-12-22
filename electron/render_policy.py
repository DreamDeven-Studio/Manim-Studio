"""Reuse Manim's writer with explicit encoding policy and OS-owned render slots.

CLI: python render_policy.py -- <command> <args...>
All participants must use the same MANIM_STUDIO_RENDER_SLOTS directory.
Existing unrelated processes are never terminated or counted as admitted jobs.
"""
import contextlib
import functools
import os
from pathlib import Path
import subprocess
import sys
import time
import atexit
import queue
import threading


class FramePipe:
    """Two owned buffers overlap pipe I/O with rendering; GL stays on its thread."""
    def __init__(self, stream):
        self.stream = stream
        self.available = queue.Queue(maxsize=2)
        self.available.put(None)
        self.available.put(None)
        self.pending = queue.Queue(maxsize=2)
        self.error = None
        self.closed = False
        self.worker = threading.Thread(target=self._run, name='studio-frame-pipe', daemon=True)
        self.worker.start()

    def _check(self):
        if self.error is not None:
            raise RuntimeError('Video frame pipe failed') from self.error
        if self.closed:
            raise RuntimeError('Video frame pipe is closed')

    def acquire(self, size):
        while True:
            self._check()
            try:
                buffer = self.available.get(timeout=.05)
                break
            except queue.Empty:
                continue
        try:
            return buffer if buffer is not None and len(buffer) == size else bytearray(size)
        except BaseException:
            self.available.put(buffer)
            raise

    def release(self, buffer):
        self.available.put(buffer)

    def submit(self, buffer):
        self._check()
        self.pending.put(buffer)

    def _run(self):
        try:
            while True:
                buffer = self.pending.get()
                if buffer is None:
                    return
                try:
                    data = memoryview(buffer)
                    while data:
                        written = self.stream.write(data)
                        if not written:
                            raise BrokenPipeError('Encoder accepted no frame data')
                        data = data[written:]
                finally:
                    self.available.put(buffer)
        except BaseException as error:
            self.error = error

    def finish(self):
        if not self.closed:
            # A failed worker cannot consume the sentinel. Never wait on its queue.
            if self.error is None:
                self.pending.put(None)
            self.worker.join()
            self.closed = True
        if self.error is not None:
            raise RuntimeError('Video frame pipe failed') from self.error


class OwnedChildren:
    """Windows job closes encoder children if a render is cancelled/crashes."""
    def __init__(self):
        self.handle = None
        if os.name != 'nt':
            return
        import ctypes as c
        from ctypes import wintypes as w
        class Basic(c.Structure):
            _fields_ = [('process_time', c.c_int64), ('job_time', c.c_int64),
                        ('flags', w.DWORD), ('min_working_set', c.c_size_t),
                        ('max_working_set', c.c_size_t), ('process_limit', w.DWORD),
                        ('affinity', c.c_size_t), ('priority', w.DWORD), ('scheduling', w.DWORD)]
        class IO(c.Structure):
            _fields_ = [(name, c.c_uint64) for name in ('read_ops','write_ops','other_ops','read_bytes','write_bytes','other_bytes')]
        class Extended(c.Structure):
            _fields_ = [('basic', Basic), ('io', IO), ('process_memory', c.c_size_t),
                        ('job_memory', c.c_size_t), ('peak_process', c.c_size_t), ('peak_job', c.c_size_t)]
        self.kernel = c.WinDLL('kernel32', use_last_error=True)
        self.kernel.CreateJobObjectW.argtypes = [c.c_void_p, w.LPCWSTR]
        self.kernel.CreateJobObjectW.restype = w.HANDLE
        self.kernel.SetInformationJobObject.argtypes = [w.HANDLE, c.c_int, c.c_void_p, w.DWORD]
        self.kernel.AssignProcessToJobObject.argtypes = [w.HANDLE, w.HANDLE]
        self.kernel.CloseHandle.argtypes = [w.HANDLE]
        self.handle = self.kernel.CreateJobObjectW(None, None)
        limits = Extended()
        limits.basic.flags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if not self.handle or not self.kernel.SetInformationJobObject(self.handle, 9, c.byref(limits), c.sizeof(limits)):
            error = c.WinError(c.get_last_error())
            self.close()
            raise error
        atexit.register(self.close)

    def assign(self, child):
        if self.handle and not self.kernel.AssignProcessToJobObject(self.handle, int(child._handle)):
            import ctypes
            error = ctypes.WinError(ctypes.get_last_error())
            child.kill()
            child.wait()
            raise error
        return child

    def close(self):
        if self.handle:
            self.kernel.CloseHandle(self.handle)
            self.handle = None


_owned_children = None


def owned_popen(*args, **kwargs):
    global _owned_children
    if _owned_children is None:
        _owned_children = OwnedChildren()
    return _owned_children.assign(subprocess.Popen(*args, **kwargs))


class RenderSlot:
    def __init__(self, root=None):
        self.root = Path(root or os.environ.get('MANIM_STUDIO_RENDER_SLOTS') or
                         Path.home() / '.manim-studio' / 'render-slots')
        self.handle = None

    def __enter__(self):
        self.root.mkdir(parents=True, exist_ok=True)
        announced = False
        while True:
            for index in range(2):
                handle = open(self.root / f'{index}.lock', 'a+b')
                if handle.seek(0, 2) == 0:
                    handle.write(b'0')
                    handle.flush()
                handle.seek(0)
                try:
                    if os.name == 'nt':
                        import msvcrt
                        msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
                    else:
                        import fcntl
                        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except OSError:
                    handle.close()
                    continue
                self.handle = handle
                return self
            if not announced:
                print('MANIM_STUDIO_RENDER_QUEUE:waiting (limit=2)', flush=True)
                announced = True
            time.sleep(.1)

    def __exit__(self, *exc):
        if self.handle:
            self.handle.close()  # OS also releases the lock after a crash.
            self.handle = None


@functools.lru_cache(maxsize=8)
def nvenc_available(ffmpeg, rgba=False):
    try:
        result = subprocess.run([ffmpeg, '-hide_banner', '-loglevel', 'error',
            '-f', 'lavfi', '-i', 'color=black:size=256x256:rate=30' + (',format=rgba' if rgba else ''), '-frames:v', '2',
            '-c:v', 'h264_nvenc', '-preset', 'p6', '-rc', 'vbr', '-cq', '18',
            '-b:v', '0', *(['-pix_fmt', 'rgba'] if rgba else []), '-f', 'null', '-'], capture_output=True, timeout=15)
        return result.returncode == 0, result.stderr.decode('utf-8', 'replace').strip()[-800:]
    except (OSError, subprocess.TimeoutExpired) as error:
        return False, str(error)


@functools.lru_cache(maxsize=8)
def videotoolbox_available(ffmpeg):
    try:
        result = subprocess.run([
            ffmpeg, '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
            '-i', 'color=black:size=256x256:rate=30', '-frames:v', '2',
            '-c:v', 'h264_videotoolbox', '-q:v', '65', '-allow_sw', '0',
            '-f', 'null', '-',
        ], capture_output=True, timeout=15)
        return result.returncode == 0, result.stderr.decode('utf-8', 'replace').strip()[-800:]
    except (OSError, subprocess.TimeoutExpired) as error:
        return False, str(error)


def encoder_arguments(codec, proxy=False):
    if codec == 'h264_nvenc':
        result = ['-preset', 'p6', '-rc', 'vbr', '-cq', '18', '-b:v', '0']
    elif codec == 'h264_videotoolbox':
        result = ['-q:v', '65', '-allow_sw', '0']
    elif codec == 'libx264':
        result = ['-preset', 'ultrafast' if proxy else 'medium', '-crf', '20' if proxy else '18']
    else:
        result = []
    if proxy:
        # NVENC uses GOP 0 for intra-only; GOP 1 is rejected by some drivers.
        result += ['-g', '0' if codec == 'h264_nvenc' else '1', '-bf', '0']
    return ['-threads', '2', '-filter_threads', '1', *result]


def prepare_writer(writer, proxy=False):
    requested = os.environ.get('MANIM_STUDIO_ENCODER', 'auto')
    # Transparent/ProRes/RGB/custom codecs stay under native Manim control.
    if writer.video_codec not in ('libx264', 'h264_nvenc', 'h264_videotoolbox') or writer.pixel_format != 'yuv420p':
        return
    if requested not in ('auto', 'cpu', 'nvenc'):
        raise ValueError('MANIM_STUDIO_ENCODER must be auto, cpu or nvenc')
    if requested == 'cpu':
        writer.video_codec = 'libx264'
    elif sys.platform == 'darwin' and requested == 'auto':
        available, reason = videotoolbox_available(writer.ffmpeg_bin)
        writer.video_codec = 'h264_videotoolbox' if available else 'libx264'
        if not available:
            print('MANIM_STUDIO_ENCODER:CPU fallback (2 threads): ' + reason, flush=True)
    else:
        # NVENC can convert RGB on the GPU. Probe the actual driver/FFmpeg
        # pair, retaining the ordinary YUV path on older installations.
        rgba = False
        if os.environ.get('MANIM_STUDIO_NVENC_RGBA', '0') == '1':
            rgba, _ = nvenc_available(writer.ffmpeg_bin, rgba=True)
        available, reason = (True, '') if rgba else nvenc_available(writer.ffmpeg_bin)
        if available:
            writer.video_codec = 'h264_nvenc'
            if rgba:
                # This is encoder INPUT format. The H.264 output remains
                # opaque 8-bit YUV420; transparent/custom codecs return above.
                writer.pixel_format = 'rgba'
        elif requested == 'nvenc' or writer.video_codec == 'h264_nvenc':
            raise RuntimeError('Requested NVENC unavailable: ' + reason)
        else:
            writer.video_codec = 'libx264'
            print('MANIM_STUDIO_ENCODER:CPU fallback (2 threads): ' + reason, flush=True)
    print('MANIM_STUDIO_ENCODER:' + writer.video_codec + (' (GPU RGBA)' if writer.video_codec == 'h264_nvenc' and writer.pixel_format == 'rgba' else ''), flush=True)


def install_writer_policy(proxy=False):
    import manimlib.scene.scene_file_writer as module
    writer_type = module.SceneFileWriter
    if getattr(writer_type, '_studio_encoding_policy', False):
        return
    original_open = writer_type.open_movie_pipe
    original_close = writer_type.close_movie_pipe
    original_write = writer_type.write_frame
    original_sp = module.sp
    proxy_input_fps = None
    from manimlib.camera.camera import Camera

    class WriterSubprocess:
        def __getattr__(self, name):
            return getattr(original_sp, name)

        def Popen(self, command, *args, **kwargs):
            command = list(command)
            # GIF has no explicit video codec. LGPL FFmpeg omits the GPL eq filter.
            if 'rawvideo' in command and '-vf' in command and '-vcodec' not in command:
                i = command.index('-vf') + 1
                command[i] = command[i].replace(',eq=saturation=1.0:gamma=1.0', '')
            if '-f' in command and 'rawvideo' in command and '-vcodec' in command:
                codec = command[command.index('-vcodec') + 1]
                if '-vf' in command:
                    i = command.index('-vf') + 1
                    # Native default eq is identity; avoid an unnecessary CPU pass.
                    command[i] = command[i].replace(',eq=saturation=1.0:gamma=1.0', '')
                if proxy and '-vf' in command:
                    i = command.index('-vf') + 1
                    command[i] += ',fps=15'
                if proxy_input_fps is not None and '-r' in command:
                    # export_clock keeps 60Hz simulation but supplies 15Hz pixels.
                    i = command.index('-r') + 1
                    command[i] = str(proxy_input_fps)
                command[-1:-1] = encoder_arguments(codec, proxy)
            return owned_popen(command, *args, **kwargs)

    def open_pipe(self, file_path):
        nonlocal proxy_input_fps
        scene = self.scene
        proxy_input_fps = (min(15, scene.camera.fps)
            if proxy and os.environ.get('MANIM_STUDIO_PROXY_DRAW_STRIDE', '1') != '0'
            and scene.window is None and scene.start_at_animation_number is None
            and scene.end_at_animation_number is None else None)
        prepare_writer(self, proxy)
        return original_open(self, file_path)

    def close_pipe(self):
        # Native Manim does not check encoder exit status before moving output.
        try:
            pipe = getattr(self, '_studio_frame_pipe', None)
            if pipe is not None:
                pipe.finish()
            self.writing_process.stdin.close()
            code = self.writing_process.wait()
            if code:
                raise RuntimeError(f'Video encoder failed (exit {code}); output not published')
            return original_close(self)
        except BaseException:
            if self.writing_process.poll() is None:
                self.writing_process.terminate()
                self.writing_process.wait()
            raise
        finally:
            self.__dict__.pop('_studio_frame_buffer', None)
            self.__dict__.pop('_studio_frame_pipe', None)

    def write_frame(self, camera):
        # Reuse one Python-owned allocation instead of read() allocating a new
        # bytearray and then copying to bytes on every frame. Keep custom camera
        # readback implementations under their owner's control.
        if (os.environ.get('MANIM_STUDIO_REUSE_FRAME_BUFFER') == '0' or
                getattr(camera.get_raw_fbo_data, '__func__', None) is not Camera.get_raw_fbo_data or
                camera.n_channels != 4):
            pipe = self.__dict__.pop('_studio_frame_pipe', None)
            if pipe is not None:
                pipe.finish()
            return original_write(self, camera)
        if not self.write_to_movie:
            return
        viewport = camera.draw_fbo.viewport
        size = viewport[2] * viewport[3] * camera.n_channels
        pipe_mode = os.environ.get('MANIM_STUDIO_ASYNC_FRAME_PIPE', 'auto')
        # Large readbacks can contend with the encoder's transfers. Repeated
        # 4K benchmarks did not show a stable win, so keep their original path.
        if pipe_mode == '1' or pipe_mode == 'auto' and size <= 1920 * 1080 * 4:
            self.__dict__.pop('_studio_frame_buffer', None)
            pipe = getattr(self, '_studio_frame_pipe', None)
            if pipe is None:
                pipe = self._studio_frame_pipe = FramePipe(self.writing_process.stdin)
            buffer = pipe.acquire(size)
            try:
                camera.blit(camera.fbo, camera.draw_fbo)
                camera.draw_fbo.read_into(buffer, viewport=viewport, components=4, dtype='f1', alignment=1)
                pipe.submit(buffer)
            except BaseException:
                pipe.release(buffer)
                raise
            if self.progress_display is not None:
                self.progress_display.update()
            return
        pipe = self.__dict__.pop('_studio_frame_pipe', None)
        if pipe is not None:
            pipe.finish()
        buffer = getattr(self, '_studio_frame_buffer', None)
        if buffer is None or len(buffer) != size:
            buffer = self._studio_frame_buffer = bytearray(size)
        camera.blit(camera.fbo, camera.draw_fbo)
        camera.draw_fbo.read_into(buffer, viewport=viewport, components=4, dtype='f1', alignment=1)
        self.writing_process.stdin.write(buffer)
        if self.progress_display is not None:
            self.progress_display.update()

    module.sp = WriterSubprocess()
    writer_type.open_movie_pipe = open_pipe
    writer_type.close_movie_pipe = close_pipe
    writer_type.write_frame = write_frame
    writer_type._studio_encoding_policy = True


def main():
    if len(sys.argv) < 3 or sys.argv[1] != '--':
        raise SystemExit('Usage: render_policy.py -- command [args...]')
    # Child inherits the reservation so nested wrappers do not deadlock.
    admitted = (os.environ.get('MANIM_STUDIO_RENDER_ADMISSION') == '1' and
                os.environ.get('MANIM_STUDIO_RENDER_RESERVED') != '1')
    # Queuing is opt-in; GPU efficiency must not be confused with throttling.
    with RenderSlot() if admitted else contextlib.nullcontext():
        env = dict(os.environ)
        if admitted:
            env['MANIM_STUDIO_RENDER_RESERVED'] = '1'
        command = sys.argv[2:]
        if Path(command[0]).stem.lower() == 'ffmpeg':
            command[1:1] = ['-threads', '2', '-filter_threads', '1', '-filter_complex_threads', '1']
            command[-1:-1] = ['-threads', '2']
        child = owned_popen(command, env=env)
        try:
            return child.wait()
        finally:
            if child.poll() is None:
                child.terminate()
                child.wait()


if __name__ == '__main__':
    raise SystemExit(main())
