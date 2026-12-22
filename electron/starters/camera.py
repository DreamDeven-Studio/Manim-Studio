# 积木运镜 · 从正面绕到背面
# 先读下方 MainScene.construct 搭建积木，再读 BeveledFace 看材质。
# 练习：把中间机位往前拖，比较前后两段速度。试着隐藏中柱顶块，检查其他八块是否留在原位。

from manimlib import *
import numpy as np

class BeveledFace(Surface):
    """六张网格在圆角处共用边界点，明暗直接写入各个顶点。"""
    def __init__(self, axis, sign, half, radius, gold, neighbors):
        self.side_axis, self.sign = axis, sign
        self.half, self.radius = half, radius
        self.is_gold, self.neighbors = gold, neighbors
        # 把密集的采样留给圆角。平面只需稀疏网格，倒角则需要更多点来表现光线变化。
        rim = np.linspace(half - radius, half, 7)[1:]
        inner = np.linspace(-half + radius, half - radius, 17)
        self.samples = np.r_[-rim[::-1], inner, rim]
        n = len(self.samples)
        super().__init__(resolution=(n, n), depth_test=True, shading=(0, 0, 0))

    def init_points(self):
        u, v = np.meshgrid(self.samples, self.samples, indexing="ij")
        i, s, h, r = self.side_axis, self.sign, self.half, self.radius
        a = np.eye(3)[(i + 1) % 3]
        b = np.eye(3)[(i + 2) % 3] * s
        q = np.eye(3)[i] * (h * s) + u.reshape(-1, 1) * a + v.reshape(-1, 1) * b
        # 把表面点夹到内部的小立方体上，沿差向量推出一个圆角半径。六个面因此能严丝合缝地相接。
        core = np.clip(q, -h + r, h - r)
        normals = q - core
        normals /= np.linalg.norm(normals, axis=1, keepdims=True)
        points = core + normals * r
        self.set_points(points)
        self.data["du_point"][:] = points + .002 * np.cross(b, normals)
        self.data["dv_point"][:] = points + .002 * np.cross(normals, a)
        self.normals = normals

    def init_colors(self):
        n = self.normals
        x, y, z = (self.get_points() / self.half).T
        nx, ny, nz = n.T
        if self.is_gold:
            hues = [[240, 126, 23], [255, 179, 31], [255, 222, 111], [159, 71, 18]]
        else:
            hues = [[24, 127, 177], [53, 177, 215], [140, 223, 246], [18, 65, 109]]
        # 法向量的三个分量平方相加为 1。用它们混合侧面与顶面的颜色，圆角就会平滑过渡。
        weights = np.column_stack((nx**2, ny**2, np.maximum(nz, 0)**2, np.minimum(nz, 0)**2))
        rgb = weights @ (np.array(hues) / 255)
        luminance = 1 + .079*z - .052*x - .028*y - .035*nx
        luminance -= .048*(x*x + y*y + z*z - 1.5)
        # 相邻面越近，遮挡越深。只有真实存在的邻块参与，最外侧的边缘不会无故变黑。
        for direction in self.neighbors:
            distance = 1 - self.get_points() @ direction / self.half
            luminance *= 1 - .17*np.exp(-distance/.13)
        rgb *= luminance[:, None]
        # 柔光箱高光聚在倒角上。正面和背面都保留清楚的层次。
        def reflection(target, spread):
            direction = np.asarray(target) / np.linalg.norm(target)
            return np.exp((n @ direction - 1) / spread)
        sheen = .69 * reflection([0, -1, .54], .012) + .55 * reflection([0, 1, .56], .014)
        sheen += .40 * reflection([-.55, -1, 0], .013) + .35 * reflection([-.52, 1, 0], .014)
        sheen += .36 * reflection([1, 0, .63], .020) + .49 * reflection([-1, 0, .63], .020)
        sheen += .18 * (1 - np.max(n*n, axis=1))
        rgb += (1 - rgb) * np.minimum(.82, sheen[:, None])
        self.data["rgba"][:, :3] = np.clip(rgb, 0, 1)
        self.data["rgba"][:, 3] = 1

def make_row(slots, y, pitch, side, gold):
    blocks = []
    for column, level in slots:
        neighbors = [np.array([dx, 0., dz]) for dx, dz in ((-1,0),(1,0),(0,-1),(0,1))
                     if (column + dx, level + dz) in slots]
        faces = [BeveledFace(i, s, side / 2, .094 * side, gold, neighbors)
                 for i in range(3) for s in (-1, 1)]
        block = SGroup(*faces)
        block.shift(np.array([column * pitch, y, level * pitch]))
        blocks.append(block)
    return blocks

class MainScene(InteractiveScene):
    """摄影机关键帧示例。"""
    def construct(self):
        self.camera.background_rgba[:] = [26/255, 30/255, 39/255, 1]
        # studio-param:gap {"owner":"@scene","label":"积木间距","description":"控制积木之间的距离，建议 0.02 到 0.3。"}
        # 第一步，中心间距等于边长加缝隙。设成 0.20 再运行，观察柱子间的空隙。
        gap = ValueTracker(0.07)
        side = 1.55
        pitch = side + float(np.clip(gap.get_value(), 0., .6))
        # 第二步，先决定位置，再算相邻面的阴影。横坐标是列，纵坐标是层。
        # 正面只能看到蓝块。把播放头拖到 1 秒，看看藏在后排的三块黄色积木。
        blue_slots = [(-1,-1), (0,-1), (0,0), (0,1), (1,-1), (1,0)]
        gold_slots = [(-1,-1), (0,-1), (1,-1)]
        blue = make_row(blue_slots, -0.5*pitch, pitch, side, False)
        gold = make_row(gold_slots,  0.5*pitch, pitch, side*.984, True)

        # 第三步，每块积木保留六个圆角面，外层 Group 让整块可以单独移动。
        # studio-name:blue_left 蓝色底座一 | 前排左侧的单层底座。
        blue_left = Group(blue[0])
        # studio-name:blue_base 中柱底座 | 三层高柱的底块。
        blue_base = Group(blue[1])
        # studio-name:middle 中柱腰块 | 高柱第二层，隐藏它可以观察层间距离。
        middle = Group(blue[2])
        # studio-name:top 中柱顶块 | 最高的一块，适合练习位置关键帧。
        top = Group(blue[3])
        # studio-name:right_base 矮柱底座 | 右侧两层积木的底块。
        right_base = Group(blue[4])
        # studio-name:right_top 矮柱顶块 | 与中柱腰块等高。
        right_top = Group(blue[5])
        # studio-name:gold_left 金色积木一 | 后排第一块，正面被底座遮挡。
        gold_left = Group(gold[0])
        # studio-name:gold_mid 金色积木二 | 后排中间一块，用它辨别镜头方向。
        gold_mid = Group(gold[1])
        # studio-name:gold_right 金色积木三 | 后排另一端，跟随镜头显露。
        gold_right = Group(gold[2])

        # 第四步，长焦近似正交投影。先固定场景，下面只改变摄影机。
        self.frame.reorient(0, 90, 0)
        self.frame.set_height(6.8)
        self.frame.set_focal_distance(900)
        self.add(blue_left, blue_base, middle, top, right_base, right_top, gold_left, gold_mid, gold_right)

        # 第五步，0 秒正面、1 秒侧上方、2 秒背面。可在时间轴拖动中间的菱形。
        # 修改机位请用相机面板。下方标记与插值代码由编辑器成对维护。

        # studio-camera:start
        # studio-camera-key id=camera-1797864406856 time=0.00 rate_func=smooth pose=reorient(0, 90, 0, height=6.80)
        # studio-camera-key id=camera-1797864407005 time=1.00 rate_func=smooth pose=reorient(83, 61, 0, height=6.80)
        # studio-camera-key id=camera-1797864407149 time=2.00 rate_func=smooth pose=reorient(145, 66, 0, height=6.80)
        studio_camera_frames = []
        studio_camera_pose_0 = self.camera.frame.copy()
        studio_camera_pose_0.reorient(0, 90, 0, height=6.80)
        studio_camera_frames.append(studio_camera_pose_0)
        studio_camera_pose_1 = self.camera.frame.copy()
        studio_camera_pose_1.reorient(83, 61, 0, height=6.80)
        studio_camera_frames.append(studio_camera_pose_1)
        studio_camera_pose_2 = self.camera.frame.copy()
        studio_camera_pose_2.reorient(145, 66, 0, height=6.80)
        studio_camera_frames.append(studio_camera_pose_2)
        def studio_camera_update(frame):
            if getattr(self, "_studio_camera_editing", False):
                return
            studio_t = self.time
            if studio_t <= 0.00:
                frame.interpolate(studio_camera_frames[0], studio_camera_frames[0], 0)
                return
            if studio_t < 1.00:
                studio_alpha = np.clip((studio_t - 0.00) / 1.000, 0, 1)
                frame.interpolate(studio_camera_frames[0], studio_camera_frames[1], smooth(studio_alpha))
                return
            if studio_t < 2.00:
                studio_alpha = np.clip((studio_t - 1.00) / 1.000, 0, 1)
                frame.interpolate(studio_camera_frames[1], studio_camera_frames[2], smooth(studio_alpha))
                return
            frame.interpolate(studio_camera_frames[-1], studio_camera_frames[-1], 1)
        self.camera.frame.add_updater(studio_camera_update)
        # studio-camera:end
        self.wait(2.2)
