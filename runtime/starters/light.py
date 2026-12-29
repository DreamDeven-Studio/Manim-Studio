# Welcome · 用粒子描出 M
# 先播放到约 1.4 秒，确认光带聚成 M，再拖回开头看每一束的路径。
# 练习：把波纹频率从 5 改成 3。开场的弯曲次数会变，末尾的字形保持不变。

from manimlib import *
import numpy as np


class MainScene(InteractiveScene):
    """星潮 · 流光。两端的彩色粒子沿三维丝带汇聚成 M。"""
    def construct(self):
        self.camera.background_rgba[:] = [6/255, 6/255, 20/255, 1]
        # studio-param:loops {"owner":"@scene","label":"波纹频率","description":"调整光带开始时的弯曲程度。"}
        loops = ValueTracker(5)
        # studio-param:timecode {"owner":"@internal","label":"场景时钟","description":"控制光丝展开与向心运动。"}
        timecode = ValueTracker(0)
        # 第一步，固定随机种子。预览、封面和导出时，同一颗粒子拿到相同的偏移和亮度。
        rng = np.random.default_rng(311091)
        def unit(x):
            u = np.clip(x, 0, 1)
            return u*u*(3-2*u)

        # 第二步，沿笔画放 520 个采样点，复制 58 束。f 记录沿笔画的位置，v 区分不同光束。
        # 每第五束选出一条散射支路，其余粒子留在笔画附近。
        n, count = 520, 58
        f = np.tile(np.linspace(0, 1, n, endpoint=False), count)
        v = np.repeat(np.linspace(-1, 1, count), n)
        split = np.repeat(np.arange(count) % 5 == 1, n)
        scatter = rng.standard_normal((len(f), 3))
        breadth = rng.uniform(.65, 1.2, size=len(f))
        random_weight = rng.random(len(f))
        # Parametric centreline of the handwritten brand mark, including its depth.
        # 第三步，四段三次贝塞尔曲线首尾相接。每段的首尾坐标是端点，中间两个点控制弯曲方向。
        # 改拱顶高度时要同时改相邻两段的公共端点，否则接缝会断开。
        path = np.array([[[-3.12,-1.57],[-2.87,-.28],[-2.30,1.58],[-1.78,1.58]],
                         [[-1.78,1.58],[-1.02,1.58],[-.71,-.58],[0,-.58]],
                         [[0,-.58],[.71,-.58],[1.02,1.58],[1.78,1.58]],
                         [[1.78,1.58],[2.30,1.58],[2.87,-.28],[3.12,-1.57]]])
        def letter(a):
            a = np.clip(a, 0, .999999)*4
            i = a.astype(int)
            w = (a-i)[:,None]
            p = path[i]
            return (1-w)**3*p[:,0]+3*(1-w)**2*w*p[:,1]+3*(1-w)*w**2*p[:,2]+w**3*p[:,3]
        # 第四步，用相邻两点的差近似切线。把切线转 90 度得到法线，粒子沿法线展开成有宽度的笔画。
        core = letter(f)
        tangent = letter(f+.0005) - letter(f-.0005)
        normal = np.column_stack((-tangent[:,1],tangent[:,0]))
        normal /= np.linalg.norm(normal,axis=1)[:,None]
        phi = v*np.pi + 7*f
        P = np.zeros((len(f),3))
        # studio-name:stars 星尘 | 远近空间里缓慢转动的星尘。
        dust = rng.uniform([-9,-6,-5],[9,6,4],size=(1750,3))
        stars = DotCloud(dust, color="#BCBCFF", radius=.012, anti_alias_width=1)
        stars.data['radius'][:,0] = .007+rng.random(len(dust))**9*.022
        stars.data['rgba'][:,3] = .09+rng.random(len(dust))**3*.68
        stars.add_updater(lambda s: s.set_points(dust @ rotation_matrix(.11*timecode.get_value(), np.array([.24,.82,.41]))))
        # studio-name:spiral 流光 | 光丝从两侧旋入标志。
        spiral = DotCloud(P, radius=.014, anti_alias_width=1.5)
        # studio-name:veil 辉光 | 随光束同步的彩色光晕。
        veil = GlowDots(P[::4], radius=.18, glow_factor=2.2)
        # studio-name:sparks 星火 | 沿光带外缘散开的高亮粒子。
        sparks = GlowDots(P[::19], radius=.11, glow_factor=1.8)
        # 第五步，调色板首尾使用同一种蓝色，循环经过端点时不会突然换色。
        palette = np.array([[.15,.63,1],[.24,.99,1],[.40,.45,1],[.64,.28,1],[.96,.41,.77],[1,.79,.34],[.96,.38,.74],[.39,.42,1],[.15,.63,1]])
        def update(m):
            sec=timecode.get_value()
            t=sec+2.2
            # q 从 0 走到 1，不同光束的延迟略有差别。0 对应流光，1 对应 M。
            q=unit((sec-.016+.066*v-.145*(.5+.5*np.cos(TAU*f)))/1.06)
            a=TAU*f+.77*t+v*.26+.03*np.sin(8*f-t)
            b=loops.get_value()*a-2.45*t+v*1.19
            sweep=(2*f-1)
            # Three-dimensional ribbons span the first frame. The same particles
            # flow directly onto the Bezier stroke of the M without a cut.
            theta=2.64*sweep+.9*sec+.18*loops.get_value()*sweep+1.74*v
            x=9.38*sweep+.96*np.cos(theta+.8)-.82*v
            y=1.53*np.sin(theta-.9*v)+.50*np.sin(6.8*sweep-2.1*sec)+.8*sweep+.28*v
            z=1.55*np.cos(theta*1.1)+.65*np.sin(theta+.4*v+sec*2.1)
            p=np.column_stack((x,y,z))
            band=phi+2.17*t+.45*np.sin(t*2.5+f*TAU)
            xy=core+normal*(np.cos(band)*.44)[:,None]
            goal=np.column_stack((xy,.48*np.sin(band)))
            cap=np.clip(1-np.minimum(f,1-f)/.027,0,1)
            tail=(tangent/np.linalg.norm(tangent,axis=1)[:,None]) * np.sign(f-.5)[:,None]
            goal[:,:2]=core+(goal[:,:2]-core)*np.sqrt(1-cap**2)[:,None]+tail*(cap*.44)[:,None]
            goal[:,2]*=np.sqrt(1-cap**2)
            # 第六步，把起点和终点按 q 混合。额外的深度起伏只在中途出现，首尾都为零。
            p=(1-q[:,None])*p+q[:,None]*goal
            p[:,2]+=np.sin(q*PI)*2*np.sin(f*18+3*t)
            p+=scatter*(.012+split*(.03+.5*random_weight**3)+np.sin(q*PI)*.24*random_weight)[:,None]
            travel=((f*2+v*.048-t*.27)%1)*8
            ramp=np.minimum(7,travel.astype(int))
            color=palette[ramp]+(palette[ramp+1]-palette[ramp])*(travel-ramp)[:,None]
            brand=np.stack((.57+.23*np.sin(3*f+band),.32+.22*np.cos(band),np.ones(len(q))),axis=1)
            color=color*(1-q[:,None])+brand*q[:,None]
            flash=(.5+.5*np.sin(14*a-t*9+v*.7))**12
            light=np.clip(.04+.27*flash+.72*random_weight**13+.13*np.cos(band)+.32*np.exp(-((t-3.51)/.16)**2),0,.98)
            rgb=color+(1-color)*light[:,None]
            strength=np.clip(.79+.15*p[:,2]+.25*flash,.29,1)
            m.set_points(p)
            m.data['rgba'][:,:3]=rgb
            m.data['rgba'][:,3]=strength
            m.data['radius'][:,0]=breadth*(.015+.012*flash+.027*random_weight**22+.002*np.clip(p[:,2],-2,4))
            # 辉光每四颗取一颗，星火每十九颗取一颗。稀疏采样保留亮点，又能减少透明叠加。
            veil.set_points(p[::4])
            veil.data['rgba'][:,:3]=color[::4]**2
            veil.data['rgba'][:,3]=.092*strength[::4]
            sparks.set_points(p[::19])
            sparks.data['rgba'][:,:3]=rgb[::19]
            sparks.data['rgba'][:,3]=.78*strength[::19]
        spiral.add_updater(update)
        self.add(stars,veil,sparks,spiral)
        # 整段只驱动一只时钟。改播放时长会改变速度，但不会改变最后的 M。
        self.play(timecode.animate.set_value(3.3),run_time=3.3,rate_func=linear)
