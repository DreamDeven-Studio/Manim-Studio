# 半径与面积 · Manim Community
# 先画半径相差一倍的两个圆，再把小圆复制为大圆的四个等面积扇形。
# 修改 radius 会同步缩放两个圆。试着把 1.24 改成 0.95，观察比例是否改变。
from manim import *


class MainScene(Scene):
    def construct(self):
        self.camera.background_color = "#191D30"
        left, right = LEFT * 3.3, RIGHT * 2.3
        radius = 1.24
        colors = ["#60DBC8", "#58AFEB", "#9176EA", "#DF88C3"]

        # studio-name:disk 小圆 | 用作一份面积
        disk = Circle(radius=radius, color=colors[0], fill_opacity=0.85).move_to(left)
        # studio-name:outline 大圆 | 半径为小圆的两倍
        outline = Circle(radius=2 * radius, color="#EBEDF9").move_to(right)
        # 每块扇形的圆心角为直角。调整 colors 可以改变四块扇形的配色。
        # studio-name:parts 四个扇形 | 逐块显示四份相同的面积
        parts = VGroup(*[
            Sector(
                radius=2 * radius, start_angle=i * PI / 2, angle=PI / 2,
                color=color, fill_opacity=0.85, stroke_color="#191D30", stroke_width=5,
            ).shift(right) for i, color in enumerate(colors)
        ])
        # studio-name:radii 半径线 | 对照长度
        radii = VGroup(
            Line(left, left + radius * UP, stroke_width=5),
            Line(right, right + 2 * radius * UP, stroke_width=5),
        )
        # studio-name:points 圆心与中点 | 大圆半径线被中点分成两个等长部分
        points = VGroup(*(Dot(p, radius=0.075) for p in [left, right, right + radius * UP]))
        outline.set_z_index(1)
        radii.set_z_index(2)
        points.set_z_index(3)
        self.play(DrawBorderThenFill(disk), Create(outline), run_time=1)
        self.play(Create(radii), FadeIn(points), run_time=0.6)
        self.bring_to_front(outline, radii, points)
        # 调大下一行播放语句的 run_time，逐块观察圆盘变成扇形的过程。
        for sector in parts:
            self.play(TransformFromCopy(disk, sector), run_time=0.6)
        self.wait(1)
