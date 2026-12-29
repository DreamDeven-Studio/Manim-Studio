# 三维三叶结 · 沿空间曲线编织线束
# 暂停并转动视角，观察交叉处谁在前面。逐个隐藏四种颜色，能看出它们共享同一条中心线。
# 练习：先把管径改成 0.25 看骨架，再改成 0.9 观察线束怎样展开。

from manimlib import *
import numpy as np


class MainScene(InteractiveScene):
    """用一束空间曲线织出三叶结，再绕它旋转一周。"""
    def construct(self):
        self.camera.background_rgba[:] = [34/255, 34/255, 34/255, 1]
        # studio-param:width {"owner":"@scene","label":"管径","description":"改变线束的粗细，建议 0.2 至 1。"}
        width = ValueTracker(0.68)
        # studio-param:turn {"owner":"@internal","label":"转角","description":"镜头围绕三叶结转动。"}
        turn = ValueTracker(0)
        # 第一步，水平转过一周，同时让俯仰角在 9 到 51 度间起伏。手动编辑时让出摄影机控制权。
        def camera(frame):
            if not getattr(self, "_studio_camera_editing", False):
                angle = turn.get_value()
                frame.reorient(angle, 30 + 21*np.sin(angle*DEGREES), 0)
        self.frame.add_updater(camera)
        # 第二步，沿中心线取 361 个点。横纵方向的倍频产生三个环，深度项把交叉处错开。
        t = np.linspace(0, TAU, 361)
        spine = np.column_stack((np.sin(t)+2*np.sin(2*t),
                                 np.cos(t)-2*np.cos(2*t), -np.sin(3*t)))
        spine[:, 1] += 0.43
        # 逐项求导得到切向量。再通过两次叉乘得到横截面内相互垂直的两个方向。
        tangent = np.column_stack((np.cos(t)+4*np.cos(2*t), -np.sin(t)+4*np.sin(2*t), -3*np.cos(3*t)))
        normal = np.cross(tangent, OUT)
        normal /= np.linalg.norm(normal, axis=1)[:,None]
        side = np.cross(normal, tangent)
        side /= np.linalg.norm(side, axis=1)[:,None]

        # 第三步，按颜色组织线束。同色线共同运动，隐藏一组就能看清穿插关系。
        # studio-name:braid 蓝色线束 | 第一组八条线，沿中心线绕行。
        # studio-name:ice 浅蓝线束 | 第二组八条线，标出反向弯折处。
        # studio-name:green 绿色线束 | 第三组八条线，对照观察扭转方向。
        # studio-name:white 白色线束 | 剩下六条线，勾出轮廓。
        braid = VGroup()
        ice = VGroup()
        green = VGroup()
        white = VGroup()
        bundles = (braid, ice, green, white)
        for i in range(30):
            # 每根线有不同起始角。2*t 让横截面在整条曲线上转两圈。
            angle = TAU*i/30 + 2*t
            offset = normal*np.cos(angle[:,None]) + side*np.sin(angle[:,None])
            color = ["#58B6D5", "#AED8E5", "#83B65B", "#F2F2F2"][i//8]
            fiber = VMobject().set_stroke(color, 2.4)
            # 把当前偏移存进默认参数 d，保证每根线独立更新。管径的一半就是它到中心线的距离。
            fiber.add_updater(lambda m, d=offset: m.set_points_as_corners(
                1.04*spine + 0.5*np.clip(width.get_value(), 0.02, 1.2)*d))
            bundles[i//8].add(fiber)
        # 第四步，深度测试决定遮挡关系，避免后画的线无条件盖住前面的线。
        for bundle in bundles:
            bundle.apply_depth_test()
        self.add(braid, ice, green, white)
        self.play(turn.animate.set_value(360), run_time=8, rate_func=linear)
