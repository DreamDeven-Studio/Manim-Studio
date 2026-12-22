"""Bounded numeric alignment reuse; object identity and updater execution remain live."""
import functools,hashlib,os
from collections import OrderedDict
import numpy as np

def install():
    if os.environ.get('MANIM_STUDIO_ALIGNMENT_CACHE','1')=='0':return None
    from manimlib.mobject.types.vectorized_mobject import VMobject
    from manimlib.utils.iterables import resize_preserving_order
    original=VMobject.align_points
    if hasattr(original,'_studio_alignment_cache'):return original._studio_alignment_cache
    methods={name:getattr(VMobject,name) for name in ('get_num_points','has_points','get_subpaths','get_subpaths_from_points','get_subpath_end_indices_from_points','get_bezier_tuples_from_points','insert_n_curves_to_point_list','resize_points','set_points','get_points','get_joint_angles')}
    entries=OrderedDict();stats={'hits':0,'misses':0,'bytes':0,'enabled':True}
    @functools.wraps(original)
    def align(self,other):
        if not stats['enabled']:return original(self,other)
        mobs=(self,other)
        if not isinstance(other,VMobject) or any(getattr(type(m),name,None) is not method for m in mobs for name,method in methods.items()):return original(self,other)
        points=[m.get_points() for m in mobs]
        if len(points[0])==len(points[1]) or min(map(len,points))<3 or sum(p.nbytes for p in points)>8*1024*1024:return original(self,other)
        if any(not np.isfinite(p).all() for p in points):return original(self,other)
        key=tuple((p.dtype.str,p.shape,float(m.tolerance_for_point_equality),hashlib.sha256(p.tobytes()).digest()) for m,p in zip(mobs,points))
        cached=entries.get(key)
        if cached is not None:
            entries.move_to_end(key);stats['hits']+=1
            for m,p in zip(mobs,cached):
                m.resize_points(len(p),resize_func=resize_preserving_order)
                m.set_points(p.copy());m.get_joint_angles()
            return self
        stats['misses']+=1;result=original(self,other)
        values=tuple(m.get_points().copy() for m in mobs);size=sum(p.nbytes for p in values)
        if size<=32*1024*1024:
            for p in values:p.flags.writeable=False
            entries[key]=values;stats['bytes']+=size
            while stats['bytes']>32*1024*1024 or len(entries)>512:
                _,old=entries.popitem(last=False);stats['bytes']-=sum(p.nbytes for p in old)
        return result
    align._studio_alignment_cache=stats;VMobject.align_points=align
    return stats
