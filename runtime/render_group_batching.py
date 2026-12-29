"""Defer skipped frames' GL batches until their next actual read.

Scene mutations and all updaters still run. Reading render_groups, including
custom scene code and force_draw, materializes the current native batches.
"""
import functools
import os


def install():
    if os.environ.get('MANIM_STUDIO_RENDER_GROUP_BATCHING', '1') != '1':
        return
    from manimlib.scene.scene import Scene
    original = Scene.assemble_render_groups
    if getattr(original, '_studio_batching', False) or hasattr(Scene, 'render_groups'):
        return

    def get_groups(scene):
        if scene.__dict__.pop('_studio_render_groups_dirty', False):
            try:
                original(scene)
            except Exception:
                scene.__dict__['_studio_render_groups_dirty'] = True
                raise
        return scene.__dict__.get('_studio_render_groups', [])

    def set_groups(scene, groups):
        scene.__dict__['_studio_render_groups'] = groups
        scene.__dict__['_studio_render_groups_dirty'] = False

    managed = property(get_groups, set_groups)
    Scene.render_groups = managed

    @functools.wraps(original)
    def assemble(scene):
        if scene.skip_animations and getattr(type(scene), 'render_groups', None) is managed:
            scene.__dict__['_studio_render_groups_dirty'] = True
            return
        scene.__dict__['_studio_render_groups_dirty'] = False
        return original(scene)

    assemble._studio_batching = True
    Scene.assemble_render_groups = assemble
