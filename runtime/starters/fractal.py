# 分形星云 · 走进曼德勃罗集
# 在下方构建场景时设定目标和倍率，显卡负责给每个像素计算颜色。
# 练习：把最终倍率从 1650 降到 800，固定播放头比较中心纹路的大小。分开隐藏亮部和暗部，观察明暗层次。

"""海马星云 · Mandelbrot set, evaluated for each point of the complex plane."""
from manimlib import *
from manimlib.shader_wrapper import ShaderWrapper
import numpy as np
import math

FRAGMENT = r"""#version 330
in vec3 xyz_coords;
out vec4 frag_color;
// 基色、细环和边缘反光分开输出，便于逐层观察。
uniform float layer, visibility, ring_strength;
uniform vec2 origin_xy;
uniform vec2 lens;
uniform float phase;
uniform vec2 origin_motion;
uniform vec2 lens_motion;

// 把二维向量的横纵坐标当作复数的实部、虚部。这里实现复数乘法。
vec2 cmul(vec2 a, vec2 b) {
    return vec2(a.x*b.x-a.y*b.y, a.x*b.y+a.y*b.x);
}
vec3 dark = vec3(0.011,0.012,0.041);
vec3 sample_mandel(vec2 c, float step_size) {
    // 先判断点是否位于主心形或二周期圆盘内。这些点不需要再进行 320 次迭代。
    vec2 m=c-vec2(0.25,0.);
    float q=dot(m,m);
    vec2 disk=c+vec2(1.,0.);
    if (q*(q+m.x)<.25*m.y*m.y || dot(disk,disk)<.0625)
        return dark;
    // Iterate z[n+1] = z[n]^2 + c together with its derivative in c.
    // 从零开始反复计算 z 的平方加 c，越早逃逸的点越远离边界。dz 用于估算边界距离。
    vec2 z=vec2(0.), dz=vec2(0.);
    int n=0;
    for (;n<320;++n){
        dz=2.*cmul(z,dz)+vec2(1.,0.);
        z=cmul(z,z)+c;
        if (dot(z,z)>256.) break;
    }
    if (n>=320) return dark;
    float log_z=log(length(z));
    // 对逃逸次数取平滑值，避免相邻色带形成生硬的台阶。
    float nu=float(n)+2.-log2(log_z);
    float dist=length(z)*log_z/max(length(dz),0.00001);
    float pixels=dist/step_size;
    vec2 normal=normalize(cmul(normalize(z),normalize(dz)*vec2(1.,-1.)));
    float lit=.5+.5*dot(normal,vec2(-.6,.8));
    float t=2.32*log(1.+nu)+.012*nu-phase;
    float w=fract(t*.50+.33);
    // 颜色依次经过深蓝、紫、青、冰白和金色。改其中一个三元组即可替换对应色带。
    vec3 ink=vec3(.01,.018,.06);
    vec3 purple=vec3(.36,.158,.77);
    vec3 teal=vec3(.13,.81,.84);
    vec3 gold=vec3(1.,.53,.14);
    vec3 ice=vec3(.77,.96,1.);
    vec3 c0=mix(ink,purple,smoothstep(.00,.25,w));
    c0=mix(c0,teal,smoothstep(.25,.43,w));
    c0=mix(c0,ice,smoothstep(.43,.53,w));
    c0=mix(c0,gold,smoothstep(.53,.66,w));
    c0=mix(c0,ink,smoothstep(.66,1.,w));
    float fade=exp(-.0051*pixels);
    float ring=pow(.5+.5*cos(6.2831853*(nu*1.0-phase*.7)),25.);
    // 先得到主体颜色，再叠加等迭代次数的纹理和边界反光。
    vec3 col=c0*(.28+.79*lit+.35*ring*ring_strength);
    col+=ice*.2*pow(lit,8.)+.13*teal*exp(-.18*pixels);
    col=mix(dark,col,fade);
    col=mix(vec3(.86,.64,.37)*(.6+.4*lit),col,smoothstep(.00,.42,pixels));
    return col;
}
void main(){
    vec2 p=xyz_coords.xy*.25;
    vec2 d=cmul(p,lens);
    vec2 dx=dFdx(d), dy=dFdy(d);
    float cell=length(lens)/540.;
    // Integrate eight stratified rays across the shutter, restricting the
    // temporal footprint so small spirals survive the fastest part of the dive.
    vec2 motion=origin_motion+cmul(p,lens_motion);
    motion*=min(.25,3.8*cell/max(1.e-12,length(motion)));
    vec3 col=vec3(0.);
    for(int i=0;i<8;i++){
        float n=float(i)+.5;
        vec2 pixel=fract(vec2(.75487766625,.569840291)*n)-.5;
        vec2 ray=d+pixel.x*dx+pixel.y*dy+(.125*n-.5)*motion;
        col+=sample_mandel(origin_xy+ray,cell);
    }
    col*=.125;
    vec2 camera=p*vec2(.5625,1.);
    col*=1.0-.22*dot(camera,camera);
    // 用亮度区间把同一画面分为互补的三组像素，关掉其中一层就能单独检查。
    float brightness = max(col.r,max(col.g,col.b));
    float zone = brightness < .09 ? 0. : (brightness < .66 ? 1. : 2.);
    if (abs(zone-layer)>.1 || visibility<=0.) discard;
    frag_color=vec4(col,visibility);
}
"""

# 这对数是复平面的目标坐标，修改末几位就能进入相邻螺旋。
TARGET=(-.74519, .11252)
ZOOM=1650.
def dolly(u):
    return (u - .190*math.tanh(u/.190)*.96
            + .031*(1.-math.cos(2.*math.pi*u))
            - .045*math.exp((u-1.)/.064))


# 用指数控制倍率。这样相同时间内放大相同倍数，靠近目标时不会突然加速。
def track(t,target,zoom):
    u=max(0.,min(1.,t*60./620.))
    s=(dolly(u)-dolly(0.))/(dolly(1.)-dolly(0.))
    # Equal increments in s multiply the scale; they never add a fixed width.
    scale=zoom**s
    span=1.295/scale
    angle=-.01+.98*s
    x,y=target
    lift=math.exp(-((s-.231)/.162)**2)*math.tanh(s/.135)
    centre=(x+((-.65-x)*math.exp(-3*s)-.36*math.sin(math.pi*s)**2-.32*lift)/scale,
            y+(-y*math.exp(-3*s)+.41*math.sin(math.pi*s)+.78*lift)/scale)
    return centre,(math.cos(angle)*span,math.sin(angle)*span),scale


# 取当前时刻前后各半帧的位置差，给像素采样提供运动方向，降低快速缩放时的闪烁。
def pose(t,target=TARGET,zoom=ZOOM):
    centre,lens,scale=track(t,target,zoom)
    a,b,_=track(t-1./120.,target,zoom)
    c,d,_=track(t+1./120.,target,zoom)
    return dict(origin_xy=centre,lens=lens,phase=.035*t+.11,
                origin_motion=(c[0]-a[0],c[1]-a[1]),
                lens_motion=(d[0]-b[0],d[1]-b[1]))


class OceanShader(ShaderWrapper):
    def init_program_code(self):
        super().init_program_code()
        # 画面坐标跟着对象移动，局部坐标留在图案上。否则拖动只会裁切画面。
        vertex = self.program_code['vertex_shader']
        vertex = vertex.replace('in vec3 point;', 'in vec3 point; in vec3 local_point;')
        self.program_code['vertex_shader'] = vertex.replace('(point - offset)', '(local_point - offset)')
        self.program_code['fragment_shader']=FRAGMENT


class ComplexPlaneField(Mobject):
    shader_folder="mandelbrot_fractal"
    data_dtype=np.dtype([("point",np.float32,(3,)), ("local_point",np.float32,(3,))])
    def set_opacity(self, opacity, **kwargs):
        self.set_uniform(visibility=float(opacity))
        return self
    def get_opacity(self):
        return self.uniforms.get("visibility", 1.)
    def init_colors(self):
        pass
    def init_points(self):
        self.set_points(np.array([DL,DR,UL,UR])*[FRAME_X_RADIUS,FRAME_Y_RADIUS,1])
        self.data['local_point'][:] = self.get_points()
        self.set_uniform(scale_factor=1.,offset=(0.,0.,0.),layer=0.,visibility=1.,ring_strength=1.,**pose(0))
    def init_shader_wrapper(self,ctx):
        self.shader_wrapper=OceanShader(ctx=ctx,vert_data=self.data,shader_folder=self.shader_folder,mobject_uniforms=self.uniforms)


class MainScene(InteractiveScene):
    """海马星云 · 从曼德勃罗集全貌潜入螺旋谷。"""
    def construct(self):
        # 第一步，把分形按像素亮度分层。黑暗区域包括集合内部和远景。
        # 三层共享坐标和迭代结果的计算方法，不把黑色区域误判成集合的精确边界。
        # studio-name:shadow 暗部 | 查看集合内部与暗色背景。
        shadow = ComplexPlaneField()
        # studio-name:rim 亮部 | 查看边界高光与最明亮的螺旋纹路。
        rim = ComplexPlaneField()
        # studio-name:field 螺旋主体 | 介于暗部与高光之间的彩色纹路。
        field=ComplexPlaneField()
        # studio-param:depth {"owner":"field","label":"最终放大倍数","description":"画面宽度按此倍数缩小，建议在 600 到 2400 之间。"}
        depth=ValueTracker(1650)
        # studio-param:clock {"owner":"@internal","label":"下潜时钟","description":"控制连续指数变焦。"}
        clock=ValueTracker(0)
        # studio-param:contrast {"owner":"rim","label":"细环强度","description":"调到 0 隐去细环，逐步增加观察同色区域的纹路。"}
        contrast = ValueTracker(1.0)
        # 第二步，每帧共用一个镜头。修改深度后，同步更新中心、倍率和旋转。
        def advance(m):
            m.set_uniform(ring_strength=float(np.clip(contrast.get_value(),0,2)), **pose(clock.get_value(),zoom=max(1.,depth.get_value())))
        # 第三步，分别控制暗部、主体和亮部。取消亮部显隐，找出最细的边界。
        for index, part in enumerate((shadow, field, rim)):
            part.set_uniform(layer=float(index))
            part.add_updater(advance)
        self.add(shadow, field, rim)
        # 第四步，从长镜头的第 6.8 秒接入，直接看到局部螺旋。
        clock.set_value(6.8)
        self.play(clock.animate.set_value(10.6),run_time=3.8,rate_func=linear)
