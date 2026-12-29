"""Bounded FP64 cubic-spline acceleration in a dedicated GPU context.

Only ordinary SciPy cubic point queries are candidates. Each new table is
checked against SciPy before GPU results are used; all unsupported cases keep
the original implementation. No scene source or integration step is changed.
"""
import atexit
from collections import OrderedDict
from concurrent.futures import Future
import functools
import os
import queue
import threading
import weakref
import numpy as np

shader_source=r'''#version 430
#extension GL_ARB_gpu_shader_fp64 : require
layout(local_size_x=128) in;
layout(std430,binding=0) readonly buffer XKnots { double tx[]; };
layout(std430,binding=1) readonly buffer YKnots { double ty[]; };
layout(std430,binding=2) readonly buffer Coefficients { double coeff[]; };
layout(std430,binding=3) readonly buffer Inputs { dvec2 xy[]; };
layout(std430,binding=4) writeonly buffer Outputs { double value[]; };
uniform int nx;
uniform int ny;
uniform uint count;
double knot(int axis,int i){return axis==0?tx[i]:ty[i];}
int span(int axis,double u,int n){
 if(u>=knot(axis,n))return n-1;
 int low=3,high=n,mid=(low+high)/2;
 while(u<knot(axis,mid)||u>=knot(axis,mid+1)){
  if(u<knot(axis,mid))high=mid;else low=mid;
  mid=(low+high)/2;
 }
 return mid;
}
dvec4 basis(int axis,int s,double u){
 double l1=u-knot(axis,s),r1=knot(axis,s+1)-u;
 double t=1.0/(r1+l1);double b0=r1*t,b1=l1*t;
 double l2=u-knot(axis,s-1),r2=knot(axis,s+2)-u;
 t=b0/(r1+l2);b0=r1*t;double saved=l2*t;
 t=b1/(r2+l1);b1=saved+r2*t;double b2=l1*t;
 double l3=u-knot(axis,s-2),r3=knot(axis,s+3)-u;
 t=b0/(r1+l3);b0=r1*t;saved=l3*t;
 t=b1/(r2+l2);b1=saved+r2*t;saved=l2*t;
 t=b2/(r3+l1);b2=saved+r3*t;double b3=l1*t;
 return dvec4(b0,b1,b2,b3);
}
void main(){
 uint i=gl_GlobalInvocationID.x;if(i>=count)return;
 double x=clamp(xy[i].x,tx[3],tx[nx]);double y=clamp(xy[i].y,ty[3],ty[ny]);
 int sx=span(0,x,nx),sy=span(1,y,ny);dvec4 bx,by;
 bx=basis(0,sx,x);by=basis(1,sy,y);
 precise double sum=0.0;
 for(int a=0;a<4;a++)for(int b=0;b<4;b++)sum+=coeff[(sx-3+a)*ny+sy-3+b]*bx[a]*by[b];
 value[i]=sum;
}'''

class GPUSpline:
 def __init__(self,ctx,spline):
  self.ctx=ctx;self.shader=ctx.compute_shader(shader_source)
  tx,ty=spline.get_knots();c=spline.get_coeffs()
  self.buffers=[ctx.buffer(np.asarray(a,dtype='f8').tobytes()) for a in (tx,ty,c)]
  self.shader['nx'].value=len(tx)-4;self.shader['ny'].value=len(ty)-4
  self.input=self.output=None;self.size=0
 def evaluate(self,x,y):
  points=np.column_stack([x,y]).astype('f8');n=len(points)
  if n!=self.size:
   if self.input is not None:self.input.release();self.output.release()
   self.input=self.ctx.buffer(reserve=points.nbytes);self.output=self.ctx.buffer(reserve=n*8);self.size=n
  self.input.write(points)
  for i,b in enumerate([*self.buffers,self.input,self.output]):b.bind_to_storage_buffer(i)
  self.shader['count'].value=n;self.shader.run(group_x=(n+127)//128);self.ctx.memory_barrier()
  return np.frombuffer(self.output.read(),dtype='f8').copy()
 def close(self):
  for b in [*self.buffers,self.input,self.output]:
   if b is not None:b.release()
  self.shader.release()


class SplineWorker:
    """All GL allocations and releases stay on the same daemon thread."""
    def __init__(self, original, limit=16):
        self.original = original
        self.limit = limit
        self.requests = queue.Queue()
        self.tables = OrderedDict()
        self.ctx = None
        self.disabled = False
        self.closed = False
        self.hits = 0
        self.fallbacks = 0
        self.last_error = None
        self.validation_errors = []
        self.lock = threading.Lock()
        self.thread = None

    def _release(self, key):
        entry = self.tables.pop(key)
        entry['gpu'].close()

    def _compute(self, spline, x, y):
        import moderngl
        if self.ctx is None:
            self.ctx = moderngl.create_standalone_context(require=430)
        for key, entry in list(self.tables.items()):
            if entry['ref']() is None:
                self._release(key)
        key = id(spline)
        arrays = (*spline.get_knots(), spline.get_coeffs())
        entry = self.tables.get(key)
        if entry is not None and (entry['ref']() is not spline or any(
                not np.array_equal(a, b) for a, b in zip(arrays, entry['arrays']))):
            self._release(key)
            entry = None
        if entry is None:
            if sum(a.nbytes for a in arrays) > 2 * 1024 * 1024:
                return None
            if not all(np.isfinite(a).all() for a in arrays):
                return None
            tx, ty, coefficients = arrays
            if (len(tx) < 8 or len(ty) < 8
                    or coefficients.size != (len(tx)-4)*(len(ty)-4)
                    or any(np.any(np.diff(knots)<0) or knots[3]>=knots[-4] for knots in (tx,ty))):
                return None
            while len(self.tables) >= self.limit:
                self._release(next(iter(self.tables)))
            entry = {'ref': weakref.ref(spline), 'arrays': tuple(a.copy() for a in arrays),
                     'gpu': GPUSpline(self.ctx, spline), 'verified': False, 'rejected': False}
            self.tables[key] = entry
        self.tables.move_to_end(key)
        if entry['rejected']:
            return None
        result = entry['gpu'].evaluate(x, y)
        if not entry['verified']:
            reference = self.original(spline, x, y)
            # FP64 implementations can differ in the last few rounding bits.
            # Reject anything beyond a tight double-precision error bound.
            if not np.array_equal(reference, result):
                self.validation_errors.append({'absolute':float(np.max(np.abs(reference-result))),
                    'scaled':float(np.max(np.abs(reference-result)/np.maximum(1,np.abs(reference))))})
            tolerance = 8 * np.finfo(np.float64).eps * np.maximum(1, np.abs(reference))
            if not np.all(np.abs(reference-result) <= tolerance):
                entry['rejected'] = True
                return reference
            entry['verified'] = True
        self.hits += 1
        return result

    def _run(self):
        try:
            while True:
                request = self.requests.get()
                if request is None:
                    break
                future, spline, x, y = request
                if not future.set_running_or_notify_cancel():
                    continue
                try:
                    future.set_result(self._compute(spline, x, y))
                except Exception as error:
                    self.disabled = True
                    self.last_error = type(error).__name__ + ': ' + str(error)
                    future.set_exception(error)
        finally:
            for key in list(self.tables):
                self._release(key)
            if self.ctx is not None:
                self.ctx.release()

    def evaluate(self, spline, x, y):
        with self.lock:
            if self.closed or self.disabled:
                return None
            if self.thread is None:
                self.thread = threading.Thread(target=self._run, name='Manim spline GPU', daemon=True)
                self.thread.start()
            future = Future()
            self.requests.put((future, spline, x, y))
        try:
            return future.result(timeout=10)
        except Exception as error:
            self.disabled = True
            self.last_error = type(error).__name__ + ': ' + str(error)
            return None

    def close(self):
        with self.lock:
            if self.closed:
                return
            self.closed = True
            self.requests.put(None)
        if self.thread is not None:
            self.thread.join(timeout=1)


def install():
    if os.environ.get('MANIM_STUDIO_SPLINE_GPU', '1') != '1':
        return None
    from scipy.interpolate import RectBivariateSpline
    original = RectBivariateSpline.ev
    if getattr(original, '_studio_spline_gpu', None) is not None:
        return original._studio_spline_gpu
    worker = SplineWorker(original)

    @functools.wraps(original)
    def evaluate(self, xi, yi, dx=0, dy=0):
        if type(self) is RectBivariateSpline and dx == 0 and dy == 0 and self.degrees == (3, 3):
            x, y = np.asarray(xi), np.asarray(yi)
            if (x.shape == y.shape and 4096 <= x.size <= 200000
                    and x.dtype.kind == 'f' and y.dtype.kind == 'f'
                    and np.isfinite(x).all() and np.isfinite(y).all()):
                result = worker.evaluate(self, x.ravel(), y.ravel())
                if result is not None:
                    return result.reshape(x.shape)
        worker.fallbacks += 1
        return original(self, xi, yi, dx=dx, dy=dy)

    evaluate._studio_spline_gpu = worker
    RectBivariateSpline.ev = evaluate
    atexit.register(worker.close)
    return worker
