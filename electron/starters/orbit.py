# 李萨如曲线 · 两个垂直振动的合成
# 先暂停，分别查看点阵、轨迹簇、白色主线和黄色追踪点。
# 练习：保持纵向频率为 2，试试横向 3、3.25、4。在相同采样区间内，小数频率的首尾可能分离。

from manimlib import *
import numpy as np


class MainScene(InteractiveScene):
    """两次互相垂直的简谐振动，合成一条李萨如曲线。"""
    def construct(self):
        self.camera.background_rgba[:] = [34/255, 34/255, 34/255, 1]
        # studio-param:horizontal {"owner":"@scene","label":"横向频率","description":"设为 3 或 5，比较水平方向的振动次数。"}
        # studio-param:vertical {"owner":"@scene","label":"纵向频率","description":"与横向频率搭配，整数比会形成闭合图形。"}
        horizontal = ValueTracker(3)
        vertical = ValueTracker(2)
        # studio-param:phase {"owner":"@internal","label":"相位","description":"驱动曲线变形。"}
        phase = ValueTracker(0)
        # 第一步，在一圈内取 481 个点。首尾都采样，不额外连线强行封口。
        t = np.linspace(0, TAU, 481)

        # 第二步，u 控制沿曲线的位置。横向振动叠加变化的相位，纵向振动固定偏移 π/4。
        # delay 只延迟横向运动，用同一个函数就能画主线和历史轨迹。
        def positions(u, delay=0):
            a, b = horizontal.get_value(), vertical.get_value()
            x = 4.85 * np.sin(a*u + phase.get_value() - delay)
            y = 2.86 * np.sin(b*u + PI/4)
            return np.column_stack((x, y, np.zeros_like(x)))

        # studio-name:grid 点阵 | 提供对称的参考平面。
        # 第三步，背景点间隔 0.6。用它观察极值位置是否随频率发生改变。
        grid = VGroup(*[Dot([x*0.6, y*0.6, 0], radius=0.013, color="#666666").set_fill("#666666", 1)
                        for x in range(-10, 11) for y in range(-5, 6)])
        # studio-name:echo 轨迹簇 | 用不同相位的细线显示连续变化。
        echo = VGroup()
        # 第四步，先画较远的历史轨迹，再画最近的。用 j=i 记住每条线的延迟，避免全部覆盖成一条。
        for i in range(24, 0, -1):
            line = VMobject().set_stroke("#58B6D5", 1.65, 0.78 - i*0.027)
            line.add_updater(lambda m, j=i: m.set_points_as_corners(positions(t, j*0.042)))
            echo.add(line)
        # studio-name:curve 主曲线 | 沿两个方向同时振动。
        curve = VMobject().set_stroke("#F2F2F2", 3.5)
        curve.add_updater(lambda m: m.set_points_as_corners(positions(t)))
        # studio-name:point 追踪点 | 标记随时间改变的位置。
        # 第五步，让追踪点也调用 positions。改变频率后，点和主线仍使用同一组参数。
        point = Dot(radius=0.109).set_fill("#FFFF00", 1)
        point.add_updater(lambda m: m.move_to(positions(phase.get_value())[0]))
        self.add(grid, echo, curve, point)
        # 第六步，8 秒内相位匀速增加一圈。 修改时长只改变演示节奏。
        self.play(phase.animate.set_value(TAU), run_time=8, rate_func=linear)
