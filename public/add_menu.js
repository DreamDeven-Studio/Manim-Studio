"use strict";
window.addMenu = window.parent.__studioPopup;

    const groups = {
      root: [["tools","⌁","基本工具"],["geometry","◇","几何图形"],["coordinates","⌗","坐标与网格"],["curves","⌁","函数与曲线"],["text","A","文字与公式"],["annotations","●","点与标注"],["characters","◉","角色"],["threeD","⬡","三维对象"],["camera","▣","摄影机与灯光"]],
      tools: [["tool:select","↖","移动/选择"],["tool:point","●","描点"],["tool:segment","╱","线段"],["tool:line","⌁","直线"],["tool:dashed","┄","虚线"],["tool:arrow","➜","向量箭头"],["tool:polygon","△","多边形"],["tool:circle","○","圆"],["tool:square","□","正方形"],["tool:rectangle","▭","长方形"]],
      geometry: [["tool:segment","╱","线段"],["tool:line","⌁","直线"],["tool:dashed","┄","辅助虚线"],["tool:arrow","➜","向量箭头"],["tool:polygon","△","多边形"],["tool:circle","○","圆"],["tool:square","□","正方形"],["tool:rectangle","▭","长方形"]],
      coordinates: [["axes","┼","二维坐标轴"],["number_plane","▦","数平面"],["three_d_axes","⌗","三维坐标轴"]],
      curves: [["function_graph","∿","函数图像"],["parametric_curve","⌁","参数曲线"],["polar_graph","◌","极坐标曲线"]],
      text: [["text","A","普通文字"],["formula","𝑥","数学公式"],["decimal","#","动态数字"]],
      annotations: [["tool:point","●","描点"],["brace","}","括号标注"],["label","T","对象标签"],["tool:segment","╱","连接线段"],["tool:dashed","┄","辅助虚线"],["tool:arrow","➜","向量箭头"]],
      characters: [["character","◉","科普搭档"]],
      threeD: [["sphere","○","球体"],["torus","◎","圆环面"],["cube","◇","立方体"],["surface","▱","参数曲面"]],
      camera: [["camera_key","▣","摄影机关键帧"],["light","☀","光源"]],
      edit: [["subdivide","⊕","在线段处细分"],["extend","⌁","从端点继续延伸  E"],["connect","╱","连接两个控制点  F"],["point","●","添加跟随控制点"],["brace","}","添加括号标注"],["label","T","添加对象标签"]],
    };
    const labels = { tools:"基本工具", geometry:"几何图形", coordinates:"坐标与网格", curves:"函数与曲线", text:"文字与公式", annotations:"点与标注", characters:"角色", threeD:"三维对象", camera:"摄影机与灯光" };
    let state = { mode:"add", target:null };
    const rows = document.getElementById("rows");
    const subrows = document.getElementById("subrows");
    const submenu = document.getElementById("submenu");
    const search = document.getElementById("search");
    const title = document.getElementById("title");
    const subtitle = document.getElementById("subtitle");
    function makeButton(item, parent, hasSubmenu=false) {
      const [kind, icon, label] = item;
      const button = document.createElement("button");
      button.innerHTML = `<i>${icon}</i><span>${label}</span><em>${hasSubmenu ? "▶" : ""}</em>`;
      if (hasSubmenu) {
        button.onclick = () => openSubmenu(kind, button);
      } else button.onclick = () => window.addMenu.choose(kind);
      parent.appendChild(button);
    }
    function openSubmenu(group, source) {
      rows.querySelectorAll("button").forEach(button => button.classList.toggle("active", button === source));
      subtitle.textContent = labels[group] || "添加";
      subrows.innerHTML = "";
      (groups[group] || []).forEach(item => makeButton(item, subrows));
      submenu.classList.add("open");
    }
    function render() {
      const query = search.value.trim().toLowerCase();
      title.textContent = state.mode === "edit" ? `编辑 · ${state.target || "曲线"}` : "添加";
      rows.innerHTML = "";
      submenu.classList.remove("open");
      let items = state.mode === "edit" ? groups.edit : groups.root;
      if (query) {
        items = Object.entries(groups).filter(([key]) => !["root","edit"].includes(key)).flatMap(([,value]) => value).filter(item => item[2].toLowerCase().includes(query) || item[0].includes(query));
        if (!items.length) rows.innerHTML = '<div class="empty">没有匹配的对象</div>';
        else items.forEach(item => makeButton(item, rows));
      } else items.forEach(item => makeButton(item, rows, state.mode !== "edit"));
    }
    search.addEventListener("input", render);
    document.body.addEventListener("mouseenter", () => window.addMenu.hover(true));
    document.body.addEventListener("mouseleave", () => window.addMenu.hover(false));
    document.addEventListener("keydown", event => { if (event.key === "Escape") window.addMenu.close(); });
    window.addMenu.onOpen(payload => { state = payload; search.value = ""; render(); if (payload?.focusSearch !== false) setTimeout(() => search.focus(), 0); });
