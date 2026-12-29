# 圆与正弦 · 让一个点写出一条波
# 把播放头放到第 1 秒。默认 8 秒转两圈，此时动点正好到达最高点。
# 练习：只把半径改成 1，检查波峰是否降低。再把圈数改成 4，比较波峰个数。

from manimlib import *
import numpy as np


class MainScene(InteractiveScene):
    """圆周运动的纵坐标，随时间展开就是正弦波。"""
    def construct(self):
        self.camera.background_rgba[:] = [34/255, 34/255, 34/255, 1]
        # studio-param:radius {"owner":"@scene","label":"半径","description":"圆的半径也是波的振幅，建议 1 至 2.2。"}
        # studio-param:turns {"owner":"@scene","label":"圈数","description":"8 秒内转过的圈数，建议 1 至 6。"}
        radius = ValueTracker(1.8)
        turns = ValueTracker(2)
        # studio-param:clock {"owner":"@internal","label":"进度","description":"记录本段时间占比。"}
        clock = ValueTracker(0)
        # 第一步，圆心固定在左侧；右侧预留 7.8 个单位给时间轴。
        center = 4.3 * LEFT
        length = 7.8

        def r():
            return np.clip(radius.get_value(), 0.1, 2.3)

        # 第二步，进度 t 从 0 到 1。转一整圈需要 2π 弧度，TAU 就是 2π。
        def angle(t):
            return TAU * np.clip(turns.get_value(), -8, 8) * t

        def orbit(t):
            return center + r() * np.array([np.cos(angle(t)), np.sin(angle(t)), 0])

        # 第三步，两个点使用完全相同的纵坐标。笔尖横向匀速移动，圆上的点沿圆弧移动。
        def graph(t):
            return np.array([-1.65 + length * t, r() * np.sin(angle(t)), 0])

        # studio-name:grid 参考线 | 标出圆心和横向时间轴。
        # 第四步，先放参照轴和刻度，再叠加亮色对象，保证动点始终清楚。
        grid = VGroup(Line(6.65*LEFT, 6.45*RIGHT), Line(center+2.5*DOWN, center+2.5*UP),
                      Line(1.65*LEFT+2.5*DOWN, 1.65*LEFT+2.5*UP))
        grid.set_stroke("#888888", 1.5)
        for i in range(17):
            x = -1.65 + length*i/16
            grid.add(Line(x*RIGHT+0.07*DOWN, x*RIGHT+0.07*UP, stroke_width=1.5, color="#AAAAAA"))
        # studio-name:circle 圆周 | 给出运动的半径。
        circle = Circle(radius=r()).set_stroke("#58B6D5", 4).move_to(center)
        circle.add_updater(lambda m: m.set_width(2*r()).move_to(center))
        # studio-name:arm 半径线 | 跟随圆周上的动点。
        arm = Line(center, orbit(0), color="#F2F2F2", stroke_width=3)
        arm.add_updater(lambda m: m.put_start_and_end_on(center, orbit(clock.get_value())))
        # studio-name:guide 等高线 | 连接同一时刻的两个等高点。
        guide = Line(orbit(0), graph(0), color="#AAAAAA", stroke_width=1.6)
        guide.add_updater(lambda m: m.put_start_and_end_on(orbit(clock.get_value()), graph(clock.get_value())))
        # studio-name:wave 正弦波 | 记录动点的高度。
        wave = VMobject().set_stroke("#83B65B", 5)
        # 第五步，每帧只采样从起点到当前进度的 400 个点，不提前画出还没有走过的波形。
        def trace(m):
            t = np.linspace(0, max(0.0001, clock.get_value()), 400)
            m.set_points_as_corners(np.column_stack((-1.65 + length*t, r()*np.sin(angle(t)), 0*t)))
        wave.add_updater(trace)
        # studio-name:particle 动点 | 沿圆周匀速转动。
        particle = Dot(radius=0.115).set_fill("#FFFF00", 1)
        particle.add_updater(lambda m: m.move_to(orbit(clock.get_value())))
        # studio-name:pen 笔尖 | 画出正弦曲线。
        pen = Dot(radius=0.09).set_fill("#FFFF00", 1)
        pen.add_updater(lambda m: m.move_to(graph(clock.get_value())))
        self.add(grid, circle, arm, guide, wave, particle, pen)
        # 第六步，使用匀速进度以保持周期不变。末尾停留 1 秒，方便检查完整波形。
        self.play(clock.animate.set_value(1), run_time=8, rate_func=linear)
        self.wait(1)
