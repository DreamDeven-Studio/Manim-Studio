'use strict';
/**
 * Manim Community (CE) 版的生成规则与失败指纹。
 *
 * 为什么单独一份：studio 现有 electron/ai_validation.cjs 的 RULES 明确绑 ManimGL
 * （manimlib / reorient / Arrow3D 等），实测把合法 CE 代码交给现有 ai_validate.py
 * 会得到 ok=false, unsupported=true。CE 必须有自己的规则与校验器，不能复用。
 *
 * 本文件里的每条“实测差异”都在本机 CE 0.21.0 上真实复现过，不是推测：
 *  - set_color_by_tex / set_color_by_tex_to_color_map 完全不生效（子对象颜色仍 #FFFFFF）
 *    → 必须拆参数按索引着色
 *  - FadeIn(mob, UP*0.2) 会把 UP*0.2 当第二个 mobject 抛 TypeError
 *    → 必须写 FadeIn(mob, shift=UP*0.2)
 *  - CairoRenderer 构造签名已变更，离屏校验只走 setup()/construct()/render()
 */

const RULES_CE = `Target: Manim Community (Manim CE), installed \`manim\` package, NOT ManimGL/manimlib. Return a complete scene preserving class names and existing behaviour.
Engine version on this machine: Manim CE 0.21.0, Python 3.12. Import only from \`manim\`: \`from manim import Scene, Text, MathTex, ...\`. Never write \`from manimlib import ...\`.
If a key ambiguity prevents understanding the requested result, return ONLY a Python comment: # STUDIO_QUESTION: one concise Chinese question. Do not ask about optional styling or details you can reasonably choose. Clear simple requests should generate immediately.
Object naming: In EVERY scene, annotate editable objects inside the class with # studio-name:variable 简短中文名 | 一句用途说明. Prefer 2–6 Chinese characters identifying purpose, not left/right or raw formulas. Preserve existing user names. The checker requires names AND descriptions, and it requires them for EVERY object in the scene (including VGroup/Group containers). Never rename Python variables to label objects.
Parameter annotations: In EVERY scene, annotate every literal ValueTracker with # studio-param:variable {"owner":"object_variable","label":"简短中文名","description":"用途说明"}. Use the owning object/group variable, @scene only for truly scene-wide controls, @internal for implementation clocks/transitions that should stay hidden. Reuse and preserve the user's annotations. Both the code and the object parameter panel use exactly this format.
Verified Manim CE 0.21 API rules. Each entry was checked against the INSTALLED version on this machine (not copied from ManimGL):
- Text color per formula term: \`MathTex.set_color_by_tex\` and \`set_color_by_tex_to_color_map\` EXIST but are SILENT NO-OPS in this version — the parts stay #FFFFFF and no error is raised. Split the formula into separate string arguments and color by index instead:
  eq = MathTex("y", "=", "A", r"\\sin(", r"\\omega t", "+", r"\\varphi", ")", font_size=64); eq[2].set_color(GREEN); eq[4].set_color(BLUE)
  Index the parts positionally; do NOT rely on \`tex_strings\` (it is not exposed on the class in 0.21).
- \`FadeIn(mob, UP * 0.2)\` passes UP*0.2 as a SECOND MOBJECT and raises "Only values of type Mobject can be added as submobjects". Always pass the offset as a keyword: \`FadeIn(mob, shift=UP * 0.2)\`, \`FadeOut(mob, shift=DOWN * 0.2)\`.
- 3D: use \`ThreeDScene\` (exists) with \`self.set_camera_orientation(phi=..., theta=...)\` and \`self.move_camera(...)\` (both exist). Angles are RADIANS; multiply DEGREES when you mean degrees.
- There is NO scene frame in CE: \`Scene\` has no \`frame\` attribute, and \`Camera\` has no \`frame_top\`/\`frame_bottom\`/\`frame_left\`/\`frame_right\`. Inspecting \`self.frame\` raises \`AttributeError: 'Probe' object has no attribute 'frame'\`; accessing \`self.camera.frame_top\` raises \`AttributeError: 'Camera' object has no attribute 'frame_top'\`. Compute edge positions from \`config.frame_height\` / \`config.frame_width\`, or just use \`to_edge(UP)\` / \`to_corner(UL)\`.
- Arrows: BOTH \`Arrow(start, end)\` and \`Arrow3D(start, end, thickness=..., height=..., base_radius=...)\` exist in CE 0.21 — use \`Arrow3D\` for 3D arrows.
- \`Surface\` in CE DOES have \`set_fill\` and \`set_stroke\` (do not avoid them). But there is NO \`SurfaceMesh\` class in 0.21 — for a wireframe use \`Surface.set_stroke(...)\` plus low opacity fill, or \`VGroup\` of \`Line\`s. \`Surface.set_fill_by_value\` exists for value-based colouring.
- \`VGroup\` may contain only VMobjects. Use \`Group\` for mixed types (e.g. a Surface together with a line).
- Configure resolution/background through \`config\` (e.g. \`config.background_color = "#222222"\`) or CLI flags, not ManimGL's \`file_writer_config\`.
- MANDATORY background: the file MUST set \`config.background_color = "#222222"\` at module level (right after the imports). This is checked mechanically — a scene that leaves Manim's default black background is rejected. Never use pure black (#000000); the studio look is dark grey #222222.
- Chinese text: use \`Text("中文", font="Microsoft YaHei")\`. MathTex renders through LaTeX (MiKTeX is installed); it does not render Chinese.
- Do not import \`manimlib\`: the installed package is Manim CE's \`manim\`. External imports are blocked by the validator and require manual review.
- Do not read/write files, execute commands, access network, use private attributes or dynamic eval. External assets/imports must be reported, not silently removed to make checks pass.
- Runtime validation constructs the scene and calls setup()/construct()/render() offscreen. Preserve the requested animation; do not replace it with pass or an empty scene to evade a failure.`;

/** 把引擎运行期错误压成稳定的签名，供“避免重复犯错”的反馈使用。 */
function fingerprintCE(error) {
  const text = String(error || '');
  if (/Only values of type .* can be added as submobjects/.test(text) && /ndarray/.test(text)) {
    return 'ce:fadein-offset-must-be-shift-keyword';
  }
  const attr = text.match(/'(\w+)' object has no attribute '(\w+)'/);
  if (attr) return `missing:${attr[1]}.${attr[2]}`;
  const keyword = text.match(/(\w+(?:\.\w+)*)\(\) got an unexpected keyword argument '(\w+)'/);
  if (keyword) return `keyword:${keyword[1]}.${keyword[2]}`;
  if (/No Scene subclass found/.test(text)) return 'no-scene-subclass';
  if (/VALIDATION_UNSUPPORTED/.test(text)) return 'unsupported';
  return /^[A-Za-z]+Error/.exec(text)?.[0] || 'RuntimeError';
}

module.exports = { RULES_CE, fingerprintCE };
