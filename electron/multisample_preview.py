"""Native 4-sample edges with size-safe resolve for thumbnails and exports."""
import os

def install():
    from manimlib.camera.camera import Camera
    from manimlib.scene.scene import Scene
    from manimlib.config import manim_config
    from OpenGL import GL as gl
    if getattr(Camera.blit,'_studio_multisample',False):return
    original=Camera.blit
    requested=os.environ.get('MANIM_STUDIO_MSAA','4')
    samples=4 if requested=='4' else 0
    if samples:
        Scene.samples=samples
        manim_config.window.setdefault('samples',samples)
    init_fbo=Camera.init_fbo
    def supported_fbo(self):
        # Offscreen contexts can expose fewer samples than the native window.
        limit=max(0,int(self.ctx.max_samples))
        if self.samples>limit:
            self.samples=next((n for n in (4,2,0) if n<=limit),0)
        return init_fbo(self)
    Camera.init_fbo=supported_fbo
    def target(camera,name,size):
        targets=getattr(camera,'_studio_resolve_targets',None)
        if targets is None:targets=camera._studio_resolve_targets={}
        saved=targets.get(name)
        if saved is not None and saved[0].size==size:return saved[0]
        if saved is not None:
            saved[0].release();saved[1].release()
        texture=camera.ctx.texture(size,components=camera.n_channels)
        fbo=camera.ctx.framebuffer(color_attachments=[texture])
        targets[name]=(fbo,texture)
        return fbo
    def rect(fbo):
        x,y,w,h=fbo.viewport
        return x,y,x+w,y+h
    def copy(src,dst,filter):
        gl.glBindFramebuffer(gl.GL_READ_FRAMEBUFFER,src.glo)
        gl.glBindFramebuffer(gl.GL_DRAW_FRAMEBUFFER,dst.glo)
        gl.glBlitFramebuffer(*rect(src),*rect(dst),gl.GL_COLOR_BUFFER_BIT,filter)
    def blit(self,src,dst):
        def samples_of(fbo):
            # ModernGL detect_framebuffer() does not reliably initialize the
            # default framebuffer's samples field on this Windows driver.
            return self.window.samples if fbo.glo==0 and self.window is not None else fbo.samples
        source_samples=samples_of(src);dest_samples=samples_of(dst)
        if not source_samples and not dest_samples:return original(self,src,dst)
        source_size=tuple(src.viewport[2:]);dest_size=tuple(dst.viewport[2:])
        if source_size==dest_size and (not source_samples or not dest_samples or source_samples==dest_samples):
            return copy(src,dst,gl.GL_NEAREST)
        # OpenGL cannot resolve multisampling and resize in the same blit.
        if source_samples:
            resolved=target(self,'source',source_size)
            copy(src,resolved,gl.GL_NEAREST);src=resolved
        if dest_samples and source_size!=dest_size:
            scaled=target(self,'destination',dest_size)
            copy(src,scaled,gl.GL_LINEAR);src=scaled
        return copy(src,dst,gl.GL_NEAREST if dest_samples else gl.GL_LINEAR)
    blit._studio_multisample=True
    Camera.blit=blit
