import { ui } from "./i18n";
import { useEffect, useState } from 'react';

type View = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom' | 'center';
const axes = [
  { axis: 'x', index: 0, positive: 'right', negative: 'left', labels: ['右视', '左视'] },
  { axis: 'y', index: 1, positive: 'back', negative: 'front', labels: ['背视', '正视'] },
  { axis: 'z', index: 2, positive: 'top', negative: 'bottom', labels: ['顶视', '底视'] },
] as const;

// Reuse the native Windows gizmo's camera matrix projection inside the Mac viewport.
export default function MacCameraGizmo({ hidden, onView }: { hidden: boolean; onView: (view: View) => void }) {
  const [matrix, setMatrix] = useState([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  useEffect(() => window.studio.onCameraOrientation(value => {
    if (value.length === 9 && value.every(Number.isFinite)) setMatrix(value);
  }), []);
  const nodes = axes.flatMap(item => ([1, -1] as const).map(sign => ({
    ...item, sign,
    x: 44 + sign * matrix[item.index] * 31,
    y: 44 - sign * matrix[3 + item.index] * 31,
    depth: sign * matrix[6 + item.index],
  })));
  return <div className="camera-gizmo mac-camera-gizmo" role="group" aria-label={ui("三维视角坐标轴")} hidden={hidden}
    onPointerDown={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
    <svg viewBox="0 0 88 88" aria-hidden="true">{nodes.map(node => <line key={`${node.axis}${node.sign}`}
      className={`gizmo-axis ${node.axis} ${node.sign < 0 ? 'negative' : ''}`}
      x1={44} y1={44} x2={node.x} y2={node.y} />)}</svg>
    <button type="button" className="gizmo-center" title={ui("重新对准场景中心")} aria-label={ui("重新对准场景中心")} onClick={() => onView('center')} />
    {nodes.map(node => <button type="button" key={`${node.axis}${node.sign}`}
      className={`gizmo-node ${node.axis} ${node.sign > 0 ? 'positive' : 'negative'}`}
      style={{ left: `${node.x / 88 * 100}%`, top: `${node.y / 88 * 100}%`, zIndex: 3 + Math.round(node.depth * 2) }}
      title={`${node.sign > 0 ? '+' : '−'}${node.axis.toUpperCase()} · ${ui(node.labels[node.sign > 0 ? 0 : 1])}`}
      aria-label={`${ui(node.labels[node.sign > 0 ? 0 : 1])}`}
      onClick={() => onView(node.sign > 0 ? node.positive : node.negative)}>{node.sign > 0 && Math.hypot(node.x - 44, node.y - 44) > 10 ? node.axis.toUpperCase() : ''}</button>)}
  </div>;
}
