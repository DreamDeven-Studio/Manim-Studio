"""Bounded JPEG transport and normalized input for the Mac editor viewport."""
import io
import os
import queue
import struct
import threading
import time
from PIL import Image


class PreviewBridge:
    def __init__(self, fd, session):
        if os.environ.get('STUDIO_EMBEDDED') == '1' or os.environ.get('MANIM_STUDIO_MAS') == '1':
            # Reparenting on a crash or force-quit must also stop a paused GL
            # loop. It may be idle without ever writing to the broken socket.
            parent = int(os.environ.get('MANIM_STUDIO_EDITOR_PID') or os.getppid())
            def watch_editor():
                while parent > 1 and os.getppid() == parent:
                    time.sleep(1)
                os._exit(0)
            threading.Thread(target=watch_editor, daemon=True, name='preview-owner').start()
        import studio_frame_channel
        self.channel = studio_frame_channel
        self.fd = fd
        self.session = session
        self.scene = None
        self.images = queue.Queue(maxsize=1)
        self.last_capture = 0.0
        self.last_signature = None
        self.last_input = 0
        self.last_position = None
        self.buttons = 0
        self.keys = set()
        self.visible = True
        self.failed = False
        self.readback = None
        threading.Thread(target=self._encode, daemon=True, name='mac-preview').start()

    def _encode(self):
        while True:
            image = self.images.get()
            try:
                image.thumbnail((1280, 720))
                output = io.BytesIO()
                rgb = image if image.mode == 'RGB' else image.convert('RGB')
                try:
                    rgb.save(output, format='JPEG', quality=88)
                finally:
                    if rgb is not image:
                        rgb.close()
                payload = output.getvalue()
                packet = struct.pack('>I', len(payload)) + payload
                view = memoryview(packet)
                while view:
                    count = self.channel.write(self.fd, view)
                    view = view[count:]
            except (OSError, ValueError) as error:
                self.failed = True
                print(f'MANIM_STUDIO_MAC_PREVIEW_ERROR:{error}', flush=True)
                try:
                    self.channel.close(self.fd)
                except OSError:
                    pass
                return
            finally:
                image.close()
                self.images.task_done()

    def signature(self, camera, control):
        frame = camera.frame
        return (id(self.scene), self.scene.time, control.get('updatedAt'),
                frame.get_points().tobytes(), frame.get_inverse_camera_rotation_matrix().tobytes())

    def needs_capture(self, camera, control):
        return bool(self.scene and self.visible and not self.failed and
                    self.signature(camera, control) != self.last_signature)

    def capture(self, camera, control):
        now = time.monotonic()
        if self.failed or not self.visible or not self.scene or self.images.unfinished_tasks:
            return
        signature = self.signature(camera, control)
        if signature == self.last_signature and not self.scene.window.has_undrawn_event():
            return
        self.last_capture = now
        self.last_signature = signature
        self.images.put_nowait(self.read_image(camera))

    def read_image(self, camera):
        _, _, width, height = camera.draw_fbo.viewport
        scale = min(1.0, 1280 / width, 720 / height)
        if scale == 1.0:
            raw = camera.get_raw_fbo_data()
            mode = {1: 'L', 2: 'LA', 3: 'RGB', 4: 'RGBA'}[camera.n_channels]
        else:
            # Downsample on the GPU before readback, rather than copying a 4K
            # RGBA image to the CPU and asking Pillow to resize every frame.
            size = (max(1, round(width * scale)), max(1, round(height * scale)))
            # A single 3:1 bilinear blit can skip thin strokes entirely. Resolve
            # large reductions through a half-size stage so every source pixel
            # contributes, without a shader pass or CPU-sized image allocation.
            intermediate_size = (max(1, width // 2), max(1, height // 2)) if scale < .5 else None
            key = (id(camera.ctx), size, intermediate_size)
            previous = getattr(self, 'readback', None)
            if previous is None or previous[0] != key:
                if previous:
                    for resource in previous[1:]:
                        if resource is not None:
                            resource.release()
                texture = camera.ctx.texture(size, 4)
                target = camera.ctx.framebuffer(color_attachments=[texture])
                intermediate_texture = camera.ctx.texture(intermediate_size, 4) if intermediate_size else None
                intermediate = camera.ctx.framebuffer(color_attachments=[intermediate_texture]) if intermediate_texture else None
                self.readback = (key, target, texture, intermediate, intermediate_texture)
            target = self.readback[1]
            # OpenGL resolves multisampling before scaling; scaling a multisample
            # framebuffer directly is invalid on Apple's OpenGL implementation.
            source = camera.fbo
            if source.samples:
                camera.blit(source, camera.draw_fbo)
                source = camera.draw_fbo
            intermediate = self.readback[3]
            if intermediate is not None:
                camera.blit(source, intermediate)
                source = intermediate
            camera.blit(source, target)
            raw = target.read(components=3, alignment=1)
            width, height = size
            mode = 'RGB'
        return Image.frombytes(mode, (width, height), raw, 'raw', mode, 0, -1)

    def _release(self, window):
        for button in (1, 2, 4):
            if self.buttons & button:
                x, y = self.last_position or (0, 0)
                window.on_mouse_release(x, y, button, 0)
        for key in self.keys:
            window.on_key_release(key, 0)
        self.buttons = 0
        self.keys.clear()

    def apply_input(self, scene, control):
        self.scene = scene
        self.visible = control.get('macVisible', True)
        packet = control.get('macInputs') or {}
        if packet.get('session') != self.session or not scene.window:
            return
        from pyglet.window import key
        window = scene.window
        width, height = window.size
        previous_ack = self.last_input
        for event in packet.get('events', [])[:128]:
            sequence = event.get('sequence', 0)
            if sequence <= self.last_input:
                continue
            self.last_input = sequence
            kind = event['type']
            mods = event.get('modifiers', 0)
            modifiers = ((key.MOD_SHIFT if mods & 1 else 0) | (key.MOD_CTRL if mods & 2 else 0)
                         | (key.MOD_ALT if mods & 4 else 0) | (key.MOD_COMMAND if mods & 8 else 0))
            if kind == 'reset':
                self._release(window)
                continue
            if kind in ('keyDown', 'keyUp'):
                code = event['key']
                name = code[3:] if code.startswith('Key') else '_' + code[5:] if code.startswith('Digit') else {
                    'ArrowLeft': 'LEFT', 'ArrowRight': 'RIGHT', 'ArrowUp': 'UP', 'ArrowDown': 'DOWN',
                    'Enter': 'ENTER', 'Escape': 'ESCAPE', 'Delete': 'DELETE', 'Backspace': 'BACKSPACE',
                    'Space': 'SPACE', 'Tab': 'TAB', 'Home': 'HOME', 'End': 'END',
                }.get(code)
                symbol = getattr(key, name, None)
                if symbol is not None:
                    if kind == 'keyDown':
                        self.keys.add(symbol)
                        window.on_key_press(symbol, modifiers)
                    else:
                        self.keys.discard(symbol)
                        window.on_key_release(symbol, modifiers)
                continue
            x, y = event['x'] * width, (1 - event['y']) * height
            old_x, old_y = self.last_position or (x, y)
            self.last_position = (x, y)
            button = event.get('button', 1)
            if kind == 'down':
                self.buttons |= button
                window.on_mouse_press(x, y, button, modifiers)
            elif kind == 'up':
                self.buttons &= ~button
                window.on_mouse_release(x, y, button, modifiers)
            elif kind == 'scroll':
                window.on_mouse_scroll(x, y, 0, event.get('delta', 0))
            elif self.buttons:
                window.on_mouse_drag(x, y, x - old_x, y - old_y, self.buttons, modifiers)
            else:
                window.on_mouse_motion(x, y, x - old_x, y - old_y)
        if self.last_input != previous_ack:
            print(f'MANIM_STUDIO_MAC_INPUT_ACK:{self.last_input}', flush=True)
