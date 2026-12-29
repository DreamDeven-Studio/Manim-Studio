"""Batch quadratic subdivision without changing curve allocation or ordering.

Large batches use FP64 compute shaders on a dedicated thread. Small batches and
unsupported devices use NumPy; customized VMobject curve methods stay native.
"""
import atexit
import functools
import heapq
import os
import threading
import queue
from concurrent.futures import Future
import numpy as np

SHADER = r'''#version 430
#extension GL_ARB_gpu_shader_fp64 : require
layout(local_size_x=128) in;
layout(std430,binding=0) readonly buffer Points { double p[]; };
layout(std430,binding=1) readonly buffer Segments { double ab[]; };
layout(std430,binding=2) readonly buffer Curves { uint curve[]; };
layout(std430,binding=3) writeonly buffer Result { double result[]; };
uniform uint count;
void main(){
 uint i=gl_GlobalInvocationID.x;if(i>=count)return;
 double a=ab[2*i],b=ab[2*i+1];uint base=9*curve[i];
 precise double end_prop=(b-a)/(1.0-a);
 for(uint d=0;d<3;d++){
  double p0=p[base+d],p1=p[base+3+d],p2=p[base+6+d];
  precise double h0=p0;
  if(a>0.0)h0=p0*(1.0-a)*(1.0-a)+2.0*p1*a*(1.0-a)+p2*a*a;
  precise double h2=p2;
  if(b<1.0)h2=p0*(1.0-b)*(1.0-b)+2.0*p1*b*(1.0-b)+p2*b*b;
  precise double hp=(1.0-a)*p1+a*p2;
  precise double h1=(1.0-end_prop)*h0+end_prop*hp;
  result[6*i+d]=h1;result[6*i+3+d]=h2;
 }
}'''

def segments(points, ipc):
    counts=ipc+1
    ids=np.repeat(np.arange(len(counts),dtype=np.uint32),counts)
    starts=np.repeat(np.cumsum(counts)-counts,counts)
    local=np.arange(len(ids))-starts
    ab=np.empty((len(ids),2),dtype='f8')
    # Use the exact upstream linspace values, including its rounded endpoint.
    for count in np.unique(counts):
        mask=counts[ids]==count
        alpha=np.linspace(0,1,int(count)+1)
        index=local[mask];ab[mask,0]=alpha[index];ab[mask,1]=alpha[index+1]
    return np.ascontiguousarray(points,dtype='f8'),ab,ids

def cpu_batch(points, ab, ids):
    p0,p1,p2=(points[ids,k] for k in range(3))
    a,b=ab[:,0,None],ab[:,1,None]
    h0=np.where(a>0,p0*(1-a)*(1-a)+2*p1*a*(1-a)+p2*a*a,p0)
    h2=np.where(b<1,p0*(1-b)*(1-b)+2*p1*b*(1-b)+p2*b*b,p2)
    hp=(1-a)*p1+a*p2;prop=(b-a)/(1-a)
    return np.stack(((1-prop)*h0+prop*hp,h2),axis=1).reshape(-1,3)

def allocate_curves(norms, n):
    """Preserve argmax's first-index ties and sequential rounding, without scans."""
    ipc=np.zeros(len(norms),dtype=int)
    heap=[(-value,index) for index,value in enumerate(norms)]
    heapq.heapify(heap)
    for _ in range(n):
        negative,index=heap[0]
        ipc[index]+=1
        # Keep the upstream multiply/divide order, including NumPy scalar types.
        value=(-negative)*(ipc[index]/(ipc[index]+1))
        heapq.heapreplace(heap,(-value,index))
    return ipc

class BatchGPU:
    def __init__(self):
        self.requests=queue.Queue();self.thread=None;self.closed=False
        self.ctx=self.shader=None;self.buffers=[];self.capacity=[]
        self.disabled=False;self.hits=0;self.cpu_hits=0;self.last_error=None
        self.verified=False
        self.lock=threading.Lock()
    def _compute(self, points, ab, ids):
        if self.ctx is None:
            import moderngl
            self.ctx=moderngl.create_standalone_context(require=430)
            self.shader=self.ctx.compute_shader(SHADER)
        data=[points.tobytes(),ab.tobytes(),ids.tobytes()]
        sizes=[len(x) for x in data]+[len(ids)*6*8]
        while len(self.buffers)<4:self.buffers.append(None);self.capacity.append(0)
        for i,size in enumerate(sizes):
            if size>self.capacity[i]:
                if self.buffers[i] is not None:self.buffers[i].release()
                self.buffers[i]=self.ctx.buffer(reserve=size);self.capacity[i]=size
            if i<3:self.buffers[i].write(data[i])
            self.buffers[i].bind_to_storage_buffer(i)
        self.shader['count'].value=len(ids)
        self.shader.run(group_x=(len(ids)+127)//128);self.ctx.memory_barrier()
        result=np.frombuffer(self.buffers[3].read(size=sizes[3]),dtype='f8').reshape(-1,3).copy()
        if not self.verified:
            expected=cpu_batch(points,ab,ids)
            if not np.all(np.isfinite(result)) or not np.all(np.abs(result-expected)<=8*np.finfo(float).eps*np.maximum(1,np.abs(expected))):
                raise ArithmeticError('GPU curve subdivision validation failed')
            self.verified=True
        return result
    def evaluate(self, points, ab, ids):
        if self.disabled or self.closed:return None
        try:
            with self.lock:
                if self.thread is None:
                    self.thread=threading.Thread(target=self._run,name='Manim curve GPU',daemon=True);self.thread.start()
                future=Future();self.requests.put((future,points,ab,ids))
            result=future.result(timeout=15)
            self.hits+=1
            return result
        except Exception as e:
            self.disabled=True;self.last_error=repr(e);return None
    def _release(self):
        for b in self.buffers:
            if b is not None:b.release()
        if self.shader is not None:self.shader.release()
        if self.ctx is not None:self.ctx.release()
    def _run(self):
        try:
            while True:
                request=self.requests.get()
                if request is None:break
                future,*args=request
                try:future.set_result(self._compute(*args))
                except Exception as e:future.set_exception(e)
        finally:self._release()
    def close(self):
        with self.lock:
            if self.closed:return
            self.closed=True;self.requests.put(None)
        if self.thread is not None:self.thread.join(timeout=1)

def install():
    if os.environ.get('MANIM_STUDIO_CURVE_BATCH','1')=='0':return None
    from manimlib.mobject.types.vectorized_mobject import VMobject
    from manimlib.utils.space_ops import get_norm
    original=VMobject.insert_n_curves_to_point_list
    if hasattr(original,'_studio_curve_batch'):return original._studio_curve_batch
    tuples=VMobject.get_bezier_tuples_from_points
    worker=BatchGPU();mode=os.environ.get('MANIM_STUDIO_CURVE_BATCH','auto')
    @functools.wraps(original)
    def insert(self,n,points):
        if (not isinstance(points,np.ndarray) or points.dtype not in (np.float32,np.float64) or points.ndim!=2
                or points.shape[1]!=3 or len(points)<3 or len(points)%2!=1 or n<0
                or len(points)+2*n>400001 or not np.isfinite(points).all() or np.max(np.abs(points))>1e15
                or getattr(type(self),'get_bezier_tuples_from_points') is not tuples):
            return original(self,n,points)
        curves=np.asarray(list(self.get_bezier_tuples_from_points(points)))
        if len(curves)+n<32:return original(self,n,points)
        # No subdivision: upstream [0, 1] evaluation preserves every point but
        # promotes to float64. Avoid allocation scans and a GPU round trip.
        if n==0:return points.astype(np.float64,copy=True)
        atol=self.tolerance_for_point_equality
        norms=[0 if get_norm(t[1]-t[0])<atol else get_norm(t[2]-t[0]) for t in curves]
        ipc=allocate_curves(norms,n)
        p,ab,ids=segments(curves,ipc)
        result=worker.evaluate(p,ab,ids) if mode!='cpu' and len(ids)>=2048 else None
        if result is None:worker.cpu_hits+=1;result=cpu_batch(p,ab,ids)
        return np.vstack((points[0],result))
    insert._studio_curve_batch=worker;VMobject.insert_n_curves_to_point_list=insert
    atexit.register(worker.close)
    return worker
