"use strict";
window.floatingMenu = window.parent.__studioPopup;

  let state = null;
  const title = document.getElementById("title");
  const content = document.getElementById("content");
  const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
  const action = payload => window.floatingMenu.action({ ...payload, target: state?.target, id: state?.id, time: state?.time });
  const button = (label, active, onClick, disabled=false, small="") => `<button class="choice${active ? " active" : ""}" ${disabled ? "disabled" : ""} data-action="${escapeHtml(onClick)}">${escapeHtml(label)}${small ? `<small>${escapeHtml(small)}</small>` : ""}</button>`;
  function bind() {
    content.querySelectorAll("[data-action]").forEach(node => node.addEventListener("click", () => {
      const command = node.dataset.action;
      if (command.startsWith("path:")) { state.motionPath = command.slice(5); action({ action:"object-option", patch:{ motionPath:state.motionPath } }); render(); }
      else if (command.startsWith("direction:")) { state.edgeDirection = command.slice(10); action({ action:"object-option", patch:{ edgeDirection:state.edgeDirection } }); render(); }
      else if (command.startsWith("transition:")) { state.transition = command.slice(11); action({ action:"object-option", patch:{ transition:state.transition } }); render(); }
      else if (command.startsWith("rate:")) action({ action:"camera-rate", rateFunc:command.slice(5) });
      else if (command.startsWith("expression:")) { state.expression = command.slice(11); action({ action:"character-expression", expression:state.expression }); render(); }
      else if (command.startsWith("character:")) action({ action:"character-action", characterAction:command.slice(10), time:state.time });
      else if (command === "character-speak") action({ action:"character-action", characterAction:"speak", time:state.time, text:String(document.getElementById("speech")?.value || "").trim() });
      else if (command === "character-blink") { state.blink = !state.blink; action({ action:"character-blink", enabled:state.blink }); render(); }
      else if (command === "character-mouth") { state.mouth = !state.mouth; action({ action:"character-mouth", enabled:state.mouth }); render(); }
      else if (command === "object-delete") action({ action:command });
      else if (command === "camera-delete") action({ action:command });
    }));
  }
  function render() {
    if (!state) return;
    if (state.kind === "character") {
      title.textContent = `${state.target || "角色"} · ${Number(state.time).toFixed(2)} 秒`;
      content.innerHTML = `<span class="label">表情</span><div class="choices">${button("自然", (state.expression || "neutral") === "neutral", "expression:neutral")}${button("开心", state.expression === "happy", "expression:happy")}${button("愤怒", state.expression === "angry", "expression:angry")}</div><span class="label">添加动作（默认 2 秒，可拖动两端调整）</span><div class="choices">${button("默认姿态", false, "character:neutral")}${button("思考", false, "character:think")}${button("看向目标", false, "character:look", false, "点击后在画面选择")}${button("指向目标", false, "character:point", false, "点击后在画面选择")}${button("讲解", false, "character:explain")}${button("惊讶", false, "character:surprise")}${button("冷静反应", false, "character:dry")}${button("结束说话", false, "character:hide_bubble")}${button(state.blink ? "自动眨眼：开" : "自动眨眼：关", state.blink, "character-blink")}${button(state.mouth ? "小嘴：显示" : "小嘴：隐藏", state.mouth, "character-mouth")}</div><span class="label">文字气泡</span><textarea id="speech" class="speech" placeholder="输入角色要说的话"></textarea><div class="choices" style="margin-top:4px">${button("显示文字气泡", false, "character-speak", false, "默认跟随角色")}</div><p>表情和动作默认持续 2 秒，可拖动片段及两端调整；片段结束后恢复对应默认状态。小嘴默认隐藏，文字气泡可单独管理。</p>`;
    } else if (state.kind === "camera-key") {
      title.textContent = `${Number(state.time).toFixed(2)} 秒摄影机关键帧`;
      content.innerHTML = `<span class="label">进入这个机位的缓动</span><div class="choices">${(state.rates || []).map(rate => button(rate.zh, state.rateFunc === rate.name, `rate:${rate.name}`, false, rate.name)).join("")}</div><button class="danger" data-action="camera-delete">删除关键帧</button>`;
    } else if (state.kind === "object-segment") {
      title.textContent = `${Number(state.fromTime).toFixed(2)} → ${Number(state.time).toFixed(2)} 秒`;
      content.innerHTML = `<span class="label">移动路径</span><div class="choices">${button("直线移动", (state.motionPath || "linear") === "linear", "path:linear")}${button("沿边缘", state.motionPath === "edge", "path:edge", !state.canUseEdge)}</div>${state.motionPath === "edge" ? `<span class="label">沿边方向</span><div class="choices">${button("最短路径", (state.edgeDirection || "shortest") === "shortest", "direction:shortest")}${button("顺时针", state.edgeDirection === "clockwise", "direction:clockwise")}${button("逆时针", state.edgeDirection === "counterclockwise", "direction:counterclockwise")}</div>` : ""}<span class="label">时间方式</span><div class="choices">${button("平滑移动", (state.transition || "smooth") === "smooth", "transition:smooth")}${button("瞬间移动", state.transition === "instant", "transition:instant")}</div><p>只控制这两个关键帧之间的运动；设置立即保存，不改变当前画面。</p>`;
    } else {
      title.textContent = `${state.target || "对象"} · ${Number(state.time).toFixed(2)} 秒`;
      content.innerHTML = `<p>关键帧只保存这个时刻的状态。移动方式请点击两个关键帧中间的连接线设置。</p><button class="danger" data-action="object-delete">删除关键帧</button>`;
    }
    bind();
  }
  document.getElementById("close").onclick = () => window.floatingMenu.close();
  document.addEventListener("keydown", event => { if (event.key === "Escape") window.floatingMenu.close(); });
  window.floatingMenu.onOpen(payload => { state = payload; render(); });
