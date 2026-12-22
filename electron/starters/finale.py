# 粒子星球 · 把平面种子铺到球面上
# 在 0 秒、1.4 秒和 2.5 秒各暂停一次，比较圆盘、折叠中途和完整星球。
# 练习：把球半径从 2.97 改为 2.5。观察主体和三条星环的相对位置，再单独关闭光晕查看粒子分布。

from manimlib import *
import numpy as np


class MainScene(InteractiveScene):
    """星葵 · 黄金角叶序从种盘铺向斐波那契球面。"""
    def construct(self):
        self.camera.background_rgba[:] = [6/255, 6/255, 20/255, 1]
        # 第一步，固定随机种子。再次运行时相同粒子保留自己的大小与亮度。
        seed = np.random.default_rng(880271)

        # studio-param:radius {"owner":"seeds","label":"球半径","description":"控制折叠后球面的半径，建议 2.4 到 3.25。"}
        radius = ValueTracker(2.97)
        # studio-param:timecode {"owner":"@internal","label":"演化时钟","description":"控制转场进度和相机轨道。"}
        timecode = ValueTracker(0)

        def smooth(u):
            v = np.clip(u,0.,1.)
            return v*v*(3.-2.*v)

        # Equal-area disk sampling, r = sqrt(u). Golden-angle azimuth is
        # preserved when the pole-to-pole height becomes z = 1 - 2u.
        # 第二步，圆盘面积与半径平方成正比，所以取平方根分布半径。黄金角使相邻种子不挤在同一条线上。
        N = 7600
        j = np.arange(N,dtype=float)+.5
        u = j/N
        arc = np.sqrt(u)
        azimuth = np.remainder(j*np.pi*(3-np.sqrt(5)),TAU)
        # 把等面积的圆盘区域映射到等高的球带。由单位球方程算出每个纬度的半径。
        z0 = 1-2*u
        r0 = np.sqrt(1-z0*z0)
        sparkle = seed.random(N)
        grain = seed.random(N)
        # studio-name:dust 星尘 | 远处的星点帮助辨认运镜方向和纵深。
        sky = seed.normal(size=(1820,3))
        sky /= np.linalg.norm(sky,axis=1)[:,None]
        sky *= seed.uniform(5.7,11,(len(sky),1))
        dust = DotCloud(sky,radius=.01,anti_alias_width=1,color='#C8CCFF')
        dust.data['radius'][:,0] = .006+.014*seed.random(len(sky))**5
        dust.data['rgba'][:,3] = .06+.4*seed.random(len(sky))**3
        sky_alpha = dust.data['rgba'][:,3].copy()
        P = np.zeros((N,3))
        # studio-name:seeds 金葵 | 黄金角种子从向日葵盘铺满球面。
        seeds = DotCloud(P,radius=.025,anti_alias_width=1.3)
        # studio-name:halo 光晕 | 为每颗种子叠上同色的柔光。
        halo = GlowDots(P,radius=.15,glow_factor=2.5)
        # studio-name:glints 星芒 | 光波扫过表面时依次闪烁。
        glints = GlowDots(P[::7],radius=.23,glow_factor=2.6)

        # Three nested curved light trails, each with a travelling crest.
        # 第三步，每圈 1420 个采样点。stripe 标记内、中、外三圈，分别控制半径与颜色。
        M = 1420
        stripe = np.repeat(np.arange(3),M)
        a = np.tile(np.linspace(0,TAU,M,endpoint=False),3)
        tail = seed.normal(size=(len(a),3))
        ribbonseed = seed.random(len(a))
        # studio-name:rings 星环 | 三条光弧绕球体运转。
        rings = DotCloud(np.zeros_like(tail),radius=.01,anti_alias_width=1.2)
        # studio-name:ringglow 环晕 | 沿光弧移动的彩色光迹。
        ringglow = GlowDots(np.zeros_like(tail[::2]),radius=.12,glow_factor=2.4)

        # 第四步，所有对象都读取同一场景时钟。k 控制圆盘折叠，pan 控制后半段的镜头移动。
        def update(m):
            seconds = timecode.get_value()
            t = seconds*.58
            # Physical dolly and leftward camera move. The fifth-order
            # interpolation settles before the end while the orbits continue.
            x = np.clip((seconds-2.50)/1.94,0.,1.)
            pan = x**3*(10+x*(-15+6*x))
            k = smooth((t-.19)/1.17)
            if not getattr(self,"_studio_camera_editing",False):
                h = 9.78-1.78*k+2.40*pan
                self.frame.reorient(-25+31*t, 35+36*k+3*t, -13+13*t, height=h)
                self.frame.set_field_of_view((45-24*pan)*DEGREES)
                right,up = self.frame.get_inverse_camera_rotation_matrix()[:2]
                self.frame.move_to(-up*(.76*(1-k)) - right*(404*h/1080*pan))
            eye = self.frame.get_inverse_camera_rotation_matrix()[2]
            # Reduce foreground speckles under the eventual title area.
            sx = sky @ self.frame.get_inverse_camera_rotation_matrix()[0]
            dust.data['rgba'][:,3] = sky_alpha * (1-.84*pan*smooth((-.2-sx)/3))
            dust.note_changed_data()
            R = np.clip(radius.get_value(),2.,3.4)
            theta = azimuth + 1.44*t + k*(.24+u*.64) + .25*k*np.sin(TAU*u-t)
            spiral = 5*azimuth - 17*arc - 1.9*t
            curl = .18*np.sin(spiral)*arc+.34*(1-u)
            # 插值的两端分别是圆盘半径和球面纬度半径。高度从轻微卷曲逐渐过渡到球面高度。
            rr = (1-k)*4.46*arc + k*R*r0
            xyz = np.column_stack((rr*np.cos(theta),rr*np.sin(theta),(1-k)*curl+k*R*z0))
            depth = xyz @ eye
            # Normals facing away receive only dim transmitted light.
            front = smooth((.9 + depth)/1.95)
            facing = 1-k+k*(.075+.925*front)
            # 第五步，使用经纬度生成明暗带。hot 越大越偏橙色，靠近背面的点降低透明度。
            band = np.sin(2*theta+3.3*z0+1.18*t)*r0+.15*z0
            hot = smooth((band-.18)/.46)
            hue = .5+.5*np.sin(3*theta+4*z0+2.7*t)
            wave = (.5+.5*np.cos(3*theta + 4*z0 - 5.2*t))**6
            rim = np.exp(-((depth-.47)/.57)**2)
            gold = np.column_stack((.98+.02*u,.43+.35*arc+.11*np.cos(spiral),.085+.22*arc))
            cold = np.column_stack((.23+.24*hue,.40+.50*hue,.98+.02*hue))
            warm = np.column_stack((1+0*u,.43+.34*hue,.23+.12*hue))
            mix = smooth((t-.24-.42*u)/.82)
            tint = gold*(1-mix[:,None]) + (cold+(warm-cold)*hot[:,None])*mix[:,None]
            pulse = (.52+.48*np.sin(spiral))**5*(1-k)+wave*k
            white = np.clip(.05+.25*pulse+.43*sparkle**10+.13*k*rim,0,.9)
            rgb = tint+(1-tint)*white[:,None]
            alpha = np.clip((.80+.13*np.sin(spiral)*(1-k)+.18*pulse+.11*k*rim)*facing,.03,1)
            m.set_points(xyz)
            m.data['radius'][:,0] = (.017+.011*grain+.010*pulse+.011*sparkle**18)*(.68+.32*facing)
            m.data['rgba'][:,:3] = rgb
            m.data['rgba'][:,3] = alpha
            halo.set_points(xyz)
            halo.data['rgba'][:,:3] = tint**1.65
            halo.data['rgba'][:,3] = (.14+.105*pulse+.09*k*rim)*alpha
            glints.set_points(xyz[::7])
            glints.data['rgba'][:,:3] = rgb[::7]
            glints.data['rgba'][:,3] = alpha[::7]*(.14+.58*pulse[::7])

            # 第六步，独立计算星环。让三条轨迹拥有不同的半径和纵向起伏，避免重合。
            ra = a+1.28*t
            rr = (1-k)*4.81+k*(R+1.55)+.18*stripe+.04*np.cos(3*ra+stripe)
            sag = (.05+.29*k)*np.sin(ra+t*.85+.46*stripe)
            rad = np.column_stack((rr*np.cos(ra),rr*np.sin(ra),sag))
            rad += tail*(.009+.065*ribbonseed**9)[:,None]
            flare = (.5+.5*np.cos(3*a-3.55*t-.37*stripe))**9
            near = smooth((rad@eye+2.)/5.)
            alpha = (.25+.69*flare)*(.22+.78*near)
            rgb = np.array([[1.,.67,.23],[.98,.51,.14],[1.,.76,.50]])[stripe]*(1-k) + k*np.array([[.21,.83,1.],[.53,.36,1.],[1.,.70,.32]])[stripe]
            rings.set_points(rad)
            rings.data['radius'][:,0] = .006+.006*flare+.016*ribbonseed**10
            rings.data['rgba'][:,:3] = rgb
            rings.data['rgba'][:,3] = alpha
            ringglow.set_points(rad[::2])
            ringglow.data['rgba'][:,:3] = rgb[::2]
            ringglow.data['rgba'][:,3] = .29*alpha[::2]

        seeds.add_updater(update)
        self.add(dust,halo,glints,seeds,ringglow,rings)
        self.play(timecode.animate.set_value(5),run_time=5,rate_func=linear)
