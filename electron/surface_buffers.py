"""Indexed native surfaces: preserve triangle order without expanding vertices."""
import os
import numpy as np


def install():
    from manimlib.mobject.mobject import Mobject
    from manimlib.mobject.types.surface import Surface
    from manimlib.shader_wrapper import ShaderWrapper
    from manimlib.utils.iterables import batch_by_property
    import moderngl
    if getattr(Mobject, '_studio_indexed_surfaces', False):
        return
    original = Mobject.get_shader_wrapper_list

    class IndexedSurface(ShaderWrapper):
        def init_vertex_objects(self):
            super().init_vertex_objects()
            self.ibo = None

        def release(self):
            if self.ibo is not None:
                self.ibo.release()
            super().release()

        def generate_vaos(self):
            self.vaos = [self.ctx.vertex_array(
                program=program, content=[(self.vbo, self.vert_format, *self.vert_attributes)],
                index_buffer=self.ibo, index_element_size=4, mode=self.render_primitive,
            ) for program in self.programs]

        def read_surfaces(self, surfaces):
            data = np.concatenate([surface.data for surface in surfaces])
            arrays = []
            offset = 0
            for surface in surfaces:
                indices = surface.get_shader_vert_indices()
                # The original numpy expansion also rejects invalid indices.
                if indices.size and (indices.min() < 0 or indices.max() >= len(surface.data)):
                    raise IndexError('Surface triangle index outside its vertex data')
                arrays.append(np.asarray(indices + offset, dtype=np.uint32))
                offset += len(surface.data)
            indices = np.concatenate(arrays)
            if not len(data) or not len(indices):
                self.release()
                return
            if self.vbo is not None and (self.vbo.size != data.nbytes or self.ibo.size != indices.nbytes):
                self.release()
            self.vert_data = data
            if self.vbo is None:
                self.vbo = self.ctx.buffer(data)
                self.ibo = self.ctx.buffer(indices)
                self.generate_vaos()
            else:
                self.vbo.write(data)
                self.ibo.write(indices)

    def eligible(surface):
        return (isinstance(surface, Surface) and surface.shader_folder == 'surface'
                and surface.render_primitive == moderngl.TRIANGLES
                and not surface.shader_code_replacements
                and type(surface.shader_wrapper) is ShaderWrapper
                and getattr(surface.get_shader_data, '__func__', None) is Mobject.get_shader_data
                and getattr(surface.get_shader_vert_indices, '__func__', None) is Surface.get_shader_vert_indices)

    def wrappers(self, ctx):
        if os.environ.get('MANIM_STUDIO_INDEXED_SURFACES', '1') == '0':
            return original(self, ctx)
        family = self.family_members_with_points()
        batches = batch_by_property(family, lambda sm: sm.get_shader_wrapper(ctx).get_id())
        result = []
        for surfaces, _ in batches:
            first = surfaces[0]
            if not all(eligible(surface) for surface in surfaces):
                wrapper = first.shader_wrapper
                wrapper.read_in([surface.get_shader_data() for surface in surfaces])
            else:
                wrapper = getattr(first, '_studio_indexed_wrapper', None)
                if wrapper is None or wrapper.ctx is not ctx or wrapper.get_id() != first.shader_wrapper.get_id():
                    if wrapper is not None:
                        wrapper.release()
                    wrapper = first._studio_indexed_wrapper = IndexedSurface(
                        ctx, first.data, shader_folder=first.shader_folder,
                        mobject_uniforms=first.uniforms, texture_paths=first.texture_paths,
                        depth_test=first.depth_test, render_primitive=first.render_primitive,
                    )
                wrapper.bind_to_mobject_uniforms(first.shader_wrapper.mobject_uniforms)
                wrapper.read_surfaces(surfaces)
            result.append(wrapper)
        return result

    Mobject.get_shader_wrapper_list = wrappers
    Mobject._studio_indexed_surfaces = True
