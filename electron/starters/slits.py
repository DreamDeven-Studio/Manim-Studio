# 双缝干涉 · 用七个画面对象做一次对照实验
# 从文件末尾 MainScene.construct 开始读。先暂停在 0.8 秒，再跳到 3.5 秒。
# 只增大缝距，中央亮纹两侧的亮纹会靠近。再固定缝距、增大波长，观察相反趋势。
# 入射波、挡板、两个开口、干涉区、光屏和光强曲线共享物理参数。隐藏图层只影响显示，不等于堵住一条缝。

"""双缝实验 / 两个同相点源。改编自原场景 DoubleSlit。
比较不同缝距下的稳态场。橙蓝表示瞬时振幅的正负。
右侧金色条与强度曲线为周期平均值，按同一缝距下中央峰值归一化。
"""
from manimlib import *
from manimlib.shader_wrapper import ShaderWrapper
import numpy as np

FRAGMENT = r"""#version 330
in vec3 xyz_coords;
out vec4 frag_color;
// 同一套波动公式供各层使用。每个对象只负责自己那段画面。
uniform float layer, visibility, gain, screen_gain, slit_radius;
uniform float spacing;
uniform float when;
uniform float wavelength, upper_gain, lower_gain;
const float wall=-3.40, screen=4.97, span=4.1;
const vec3 gold=vec3(1.,.735,.34), ice=vec3(.41,.84,1.);
const float tau=6.28318530718;
float sq(float x){ return x*x; }
float gauss(float x){return exp(-x*x);}
void main(){
  vec2 p=xyz_coords.xy;
  float x=p.x, y=p.y, yy=abs(y), gap=spacing*.5;
  // 第 1 步：先划分空间。两处开口会跟着缝距一起移动。
  float cut = abs(yy-gap);
  float part = x < wall-.025 ? 0. : x > screen+.60 ? 6. :
               x >= screen-.02 ? 5. : x > wall+.025 ? 4. :
               cut > slit_radius+.015 ? 1. : (y>0. ? 2. : 3.);
  if (abs(layer-part)>.1 || visibility<=0.) discard;
  float X=x-wall;
  float edge=screen-wall;
  float t=1.95*when;
  float k=tau/wavelength;
  vec3 base=vec3(.009,.022,.055)+vec3(.009,.023,.051)*exp(-.039*dot(p,p));
  vec3 c=base;
  // 第 2 步：d.x 是到上缝的距离，d.y 是到下缝的距离。
  // 路程差乘波数 k 得到相位差。半波长的奇数倍会相消。
  vec2 d=vec2(length(vec2(clamp(X,0.,edge),y-gap)),length(vec2(clamp(X,0.,edge),y+gap)));
  vec2 a=inversesqrt(1.+.55*d)*smoothstep(vec2(0.),vec2(.48),t-d);
  a *= vec2(upper_gain,lower_gain);
  // 第 3 步：光屏记录周期平均强度。干涉项决定哪些位置变亮。
  float power=dot(a,a)+2.*a.x*a.y*cos(k*(d.x-d.y));
  float I=clamp(.25*power*(1.+.55*length(vec2(edge,gap))),0.,1.);
  I=clamp(I*screen_gain,0.,1.);
  vec3 ink=base;
  if (x<screen) {
    // 第 4 步：左侧画平面波，右侧把两个点源的瞬时振幅相加。
    // 橙色和蓝色标记正负振幅，并不是两种波长。
    float v=dot(a,cos(k*(t-d)));
    if(X<0.0)v=.68*cos(k*(t-X));
    float w=abs(v)*gain;
    vec3 pigment=v>0.?vec3(1.,.375,.093):vec3(.053,.50,1.);
    vec3 peak=v>0.?vec3(1.,.84,.52):vec3(.49,.969,1.);
    float amt=1.-exp(-1.65*w);
    float hi=smoothstep(.35,1.15,w);
    ink+=mix(pigment,peak,.95*hi*hi)*amt*(.63+.55*w);
    float src=length(vec2(X,yy-gap));
    ink+=vec3(1.,.75,.38)*(.46*exp(-5.2*src)+.52*exp(-24.*src));
    ink+=.04*ice*exp(-abs(X)*4.);
  } else {
    // 第 5 步：金色窄条和右侧曲线共用 I，亮纹与波峰一一对齐。
    float u=x-screen;
    if(u<.51) ink+=vec3(.048,.042,.04)+mix(gold,vec3(1.,.976,.75),I*I)*I;
    if(u>.66){
      float g=u-.685;
      float h=g-1.343*I;
      ink+=gold*(.19+.09*I)*(1.-smoothstep(-.006,.006,h));
      float d1=abs(h)/max(1.,length(vec2(1.,dFdy(h)*135.)));
      ink+=vec3(1.,.88,.62)*(.9*gauss(d1/.012)+.28*gauss(d1/.052));
    }
    ink+=gold*I*.18*exp(-2.*u);
  }
  c=ink;
  float b=abs(yy-gap);
  c=mix(c,vec3(.88,.94,1.), (1.-smoothstep(.013,.023,abs(X)))*smoothstep(slit_radius-.005,slit_radius+.005,b));
  c=mix(c,vec3(1.,.875,.7),(1.-smoothstep(.003,.012,abs(x-screen))));
  c+=.075*ice*exp(-18.*abs(X))*smoothstep(.08,.11,b);
  frag_color=vec4(c,visibility);
}
"""
# 这段桥接代码把上面的逐像素计算交给显卡。每一层都使用相同的空间坐标，边界才能对齐。
class WaveShader(ShaderWrapper):
    def init_program_code(self):
        super().init_program_code()
        # 画面坐标跟着对象移动，局部坐标留在图案上。否则拖动只会裁切画面。
        vertex = self.program_code['vertex_shader']
        vertex = vertex.replace('in vec3 point;', 'in vec3 point; in vec3 local_point;')
        self.program_code['vertex_shader'] = vertex.replace('(point - offset)', '(local_point - offset)')
        self.program_code['fragment_shader']=FRAGMENT

class WaveField(Mobject):
    # 每一层只占用相关的画布区域，选中光屏后可单独平移它。
    def bind_layer(self, index):
        left, right = [
            (-FRAME_X_RADIUS, -3.425), (-3.425, -3.375),
            (-3.425, -3.375), (-3.425, -3.375), (-3.375, 4.95),
            (4.95, 5.57), (5.57, FRAME_X_RADIUS),
        ][index]
        bottom, top = -FRAME_Y_RADIUS, FRAME_Y_RADIUS
        if index == 2:
            bottom = 0
        if index == 3:
            top = 0
        points = np.array([[left,bottom,0], [right,bottom,0], [left,top,0], [right,top,0]])
        self.set_points(points)
        self.data['local_point'][:] = points
        self.set_uniform(layer=float(index))

    shader_folder="mandelbrot_fractal"
    data_dtype=np.dtype([("point",np.float32,(3,)), ("local_point",np.float32,(3,))])
    # 自定义着色器没有默认 rgba 顶点列，显隐按钮应改本层的透明度。
    def set_opacity(self, opacity, **kwargs):
        self.set_uniform(visibility=float(opacity))
        return self

    def get_opacity(self):
        return self.uniforms.get("visibility", 1.)

    def init_colors(self): pass
    def init_points(self):
        # 四个角覆盖整个画面。着色器根据 layer 只保留本对象负责的区域。
        self.set_points(np.array([DL,DR,UL,UR])*[FRAME_X_RADIUS,FRAME_Y_RADIUS,1])
        self.data['local_point'][:] = self.get_points()
        self.set_uniform(scale_factor=1.,offset=(0.,0.,0.),when=0.,spacing=2.62,wavelength=.44,upper_gain=1.,lower_gain=1.,layer=0.,visibility=1.,gain=1.,screen_gain=1.,slit_radius=.093)
    def init_shader_wrapper(self,ctx):
        self.shader_wrapper=WaveShader(ctx=ctx,vert_data=self.data,shader_folder=self.shader_folder,mobject_uniforms=self.uniforms)

class MainScene(InteractiveScene):
    """双缝干涉。先读这里的搭建顺序，再回到文件顶部查每一层怎样着色。"""
    def construct(self):
        # 第一步，约定单位。画面中的长度用同一种单位，计算时只比较缝距与波长之比。
        # studio-param:clock {"owner":"@internal","label":"传播时钟","description":"同步所有层，不用逐个拖动。"}
        clock = ValueTracker(5.033333333333333)
        # studio-param:wavelength {"owner":"field","label":"波长","description":"增大波长会拉开亮纹。建议 0.3 到 0.8。"}
        wavelength = ValueTracker(0.495)
        # studio-param:separation {"owner":"wall","label":"初始缝距","description":"两个缝中心之间的距离。建议 1 到 4。"}
        separation = ValueTracker(2.62)
        # studio-param:wide {"owner":"wall","label":"最终缝距","description":"调到与初始缝距相同，就能固定两缝的位置。"}
        wide = ValueTracker(4.42)
        # studio-param:opening {"owner":"wall","label":"开口半宽","description":"只改变开口示意宽度，点源近似下不计算单缝衍射。"}
        opening = ValueTracker(0.093)
        # studio-param:gain {"owner":"incident","label":"波场对比度","description":"调节橙蓝色波纹的明暗，建议 0.5 到 1.5。"}
        gain = ValueTracker(1.0)
        # studio-param:exposure {"owner":"screen","label":"光屏曝光","description":"同时调整亮纹与曲线的显示比例，1 表示按双源中央峰值归一化。"}
        exposure = ValueTracker(1.0)

        # studio-param:upper_power {"owner":"upper","label":"上缝振幅","description":"设为 0 关闭上方点源，比较单源与双源的光强。"}
        upper_power = ValueTracker(1.0)
        # studio-param:lower_power {"owner":"lower","label":"下缝振幅","description":"设为 0 关闭下方点源，设为 1 恢复双缝。"}
        lower_power = ValueTracker(1.0)

        # 第二步，从左到右搭好装置。每个变量对应对象列表中一行。
        # 在时间线上把播放头拖到 0.6 秒后，依次关掉光屏、曲线，比较它们各自显示什么。
        # studio-name:incident 入射平面波 | 从左向右传播的平行波面。
        incident = WaveField()
        # studio-name:wall 双缝挡板 | 挡板上两处缺口的位置由初始缝距和最终缝距共同决定。
        wall = WaveField()
        # studio-name:upper 上方狭缝 | 发出第一束圆形波的上方开口。
        upper = WaveField()
        # studio-name:lower 下方狭缝 | 与上缝同相的第二处开口。
        lower = WaveField()
        # studio-name:field 干涉波场 | 叠加两个点源的振幅，颜色显示正负。
        field = WaveField()
        # studio-name:screen 观察光屏 | 用金色亮度显示平均强度。
        screen = WaveField()
        # studio-name:profile 光强曲线 | 曲线向右伸出的距离表示对应高度的光强。
        profile = WaveField()

        # 第三步，把时间换成实际缝距。平滑插值使开头和结尾的速度都为零。
        def advance(m):
            sec = clock.get_value()
            u = np.clip((sec - 5.22) / 2.90, 0., 1.)
            k = u*u*(3-2*u)
            spacing = (1-k)*separation.get_value() + k*wide.get_value()
            m.set_uniform(
                when=float(sec-.46), spacing=float(np.clip(spacing,.35,4.8)),
                wavelength=float(max(.12,wavelength.get_value())),
                slit_radius=float(np.clip(opening.get_value(),.04,.15)),
                upper_gain=float(np.clip(upper_power.get_value(),0,1)),
                lower_gain=float(np.clip(lower_power.get_value(),0,1)),
                gain=float(np.clip(gain.get_value(),0,2)),
                screen_gain=float(np.clip(exposure.get_value(),0,2)),
            )

        # 第四步，按着色器中的区域编号绑定对象。显隐独立，传播时间共用。
        for index, part in enumerate((incident, wall, upper, lower, field, screen, profile)):
            part.bind_layer(index)
            part.add_updater(advance)

        # 第五步，分拍出现。先看入射方向，再看双缝、波场，最后读出光强。
        # 各段首尾相接，传播时钟不回零。最后停在较大的缝距，便于比较条纹。
        self.add(incident, wall)
        self.play(clock.animate.set_value(5.133333333333333), run_time=0.1, rate_func=linear)
        self.add(upper, lower)
        self.play(clock.animate.set_value(5.233333333333333), run_time=0.1, rate_func=linear)
        self.add(field)
        self.play(clock.animate.set_value(5.433333333333333), run_time=0.2, rate_func=linear)
        self.add(screen)
        self.play(clock.animate.set_value(5.633333333333333), run_time=0.2, rate_func=linear)
        self.add(profile)
        self.play(clock.animate.set_value(8.9), run_time=3.2666666666666666, rate_func=linear)
