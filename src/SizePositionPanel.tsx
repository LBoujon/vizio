import { useEffect, useState } from 'react';
import { connectorLengths, DiagramShape, OrthogonalObstacle, toCentimeters, Unit } from './geometry';

type Props = {
  shape: DiagramShape | null;
  activeSegment: number | null;
  unit: Unit;
  pixelsPerUnit: number;
  obstacles: OrthogonalObstacle[];
  onChangeShape: (id: string, patch: Partial<DiagramShape>) => void;
  onClose: () => void;
};

type PinPos = 'center' | 'top-left' | 'bottom-left' | 'top-right' | 'bottom-right';

function fmtVal(n: number, suffix: string): string {
  const rounded = Number(n.toFixed(4));
  return `${Object.is(rounded, -0) ? 0 : rounded} ${suffix}`;
}

function parseNumericInput(raw: string, targetUnit: Unit): number | null {
  const cleaned = raw.trim().replace(/,/g, '.');
  const unitMatch = cleaned.match(/(mm|cm|m|ft|in|grad|deg|°)\s*$/i);
  const expr = unitMatch ? cleaned.slice(0, unitMatch.index).trim() : cleaned;
  // Support simple + / - arithmetic like "12.4 + 3.5"
  if (!/^[+-]?\d*\.?\d+(\s*[+-]\s*\d*\.?\d+)*$/.test(expr)) return null;
  const parts = expr.match(/[+-]?\s*\d*\.?\d+/g);
  if (!parts) return null;
  const num = parts.reduce((sum, token) => sum + parseFloat(token.replace(/\s+/g, '')), 0);
  if (!Number.isFinite(num)) return null;
  if (unitMatch) {
    const u = unitMatch[1].toLowerCase();
    if (u === 'm' || u === 'cm' || u === 'mm' || u === 'ft' || u === 'in') {
      const inCm = toCentimeters(num, u as Unit);
      return inCm / toCentimeters(1, targetUnit);
    }
  }
  return num;
}

function EditableRow({ label, value, onCommit }: { label: string; value: string; onCommit: (raw: string) => void }) {
  const [draft, setDraft] = useState(value);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!editing) setDraft(value);
  }, [value, editing]);

  const finish = () => {
    setEditing(false);
    if (draft.trim() !== value.trim()) onCommit(draft);
  };

  return (
    <div className="sp-row">
      <span className="sp-label">{label}</span>
      <input
        className="sp-input"
        value={editing ? draft : value}
        onFocus={(e) => { setEditing(true); setDraft(value); e.currentTarget.select(); }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={finish}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { finish(); e.currentTarget.blur(); }
          if (e.key === 'Escape') { setEditing(false); setDraft(value); e.currentTarget.blur(); }
        }}
      />
    </div>
  );
}

export function SizePositionPanel({ shape, activeSegment, unit, pixelsPerUnit, obstacles, onChangeShape, onClose }: Props) {
  const [pinPos, setPinPos] = useState<PinPos>('center');

  if (!shape) return null;

  const isConnector = shape.kind === 'connector' && shape.nodes && shape.nodes.length >= 2;

  if (isConnector && shape.nodes) {
    const nodes = shape.nodes;
    const segIdx = activeSegment !== null && activeSegment >= 0 && activeSegment < nodes.length - 1 ? activeSegment : 0;
    const isSingleSeg = nodes.length === 2 || activeSegment !== null;
    const n1 = isSingleSeg ? nodes[segIdx] : nodes[0];
    const n2 = isSingleSeg ? nodes[segIdx + 1] : nodes[nodes.length - 1];
    const endIdx = isSingleSeg ? segIdx + 1 : nodes.length - 1;
    const startIdx = isSingleSeg ? segIdx : 0;

    const x1 = n1.x / pixelsPerUnit;
    const y1 = n1.y / pixelsPerUnit;
    const x2 = n2.x / pixelsPerUnit;
    const y2 = n2.y / pixelsPerUnit;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const chord = Math.hypot(dx, dy);
    // Visio convention: 0 grad = right, +90 grad = up
    const angleDeg = (Math.atan2(-dy, dx) * 180) / Math.PI;
    const lengthsPx = connectorLengths(nodes, shape.connectorStyle ?? 'straight', obstacles);
    const totalCurve = lengthsPx.reduce((s, l) => s + l, 0) / pixelsPerUnit;
    const segCurve = (lengthsPx[segIdx] ?? 0) / pixelsPerUnit;

    // Perpendicular sagitta ("Alto") of the segment midpoint
    const midCtrlX = (n1.outX + n2.inX) / 2;
    const midCtrlY = (n1.outY + n2.inY) / 2;
    const midChordX = (n1.x + n2.x) / 2;
    const midChordY = (n1.y + n2.y) / 2;
    const lenPx = Math.hypot(n2.x - n1.x, n2.y - n1.y) || 1;
    const perpX = -(n2.y - n1.y) / lenPx;
    const perpY = (n2.x - n1.x) / lenPx;
    const sagittaPx = ((midCtrlX - midChordX) * perpX + (midCtrlY - midChordY) * perpY) * 0.75;
    const sagitta = sagittaPx / pixelsPerUnit;

    const updateNodeEndpoint = (idx: number, nextX: number, nextY: number) => {
      const nextNodes = nodes.map((nd, i) => {
        if (i !== idx) return nd;
        const ddx = nextX - nd.x, ddy = nextY - nd.y;
        return { ...nd, x: nextX, y: nextY, inX: nd.inX + ddx, inY: nd.inY + ddy, outX: nd.outX + ddx, outY: nd.outY + ddy, attached: undefined };
      });
      onChangeShape(shape.id, { nodes: nextNodes });
    };

    const setLengthOrAngle = (newLen: number, newAngleDeg: number) => {
      const rad = (newAngleDeg * Math.PI) / 180;
      const nx2 = (x1 + newLen * Math.cos(rad)) * pixelsPerUnit;
      const ny2 = (y1 - newLen * Math.sin(rad)) * pixelsPerUnit;
      updateNodeEndpoint(endIdx, nx2, ny2);
    };

    const setSagitta = (newSag: number) => {
      const targetOffsetPx = (newSag * pixelsPerUnit) / 0.75;
      const nextNodes = [...nodes];
      const a = nextNodes[startIdx], b = nextNodes[endIdx];
      nextNodes[startIdx] = {
        ...a,
        outX: a.x + (b.x - a.x) / 3 + perpX * targetOffsetPx,
        outY: a.y + (b.y - a.y) / 3 + perpY * targetOffsetPx,
      };
      nextNodes[endIdx] = {
        ...b,
        inX: a.x + ((b.x - a.x) * 2) / 3 + perpX * targetOffsetPx,
        inY: a.y + ((b.y - a.y) * 2) / 3 + perpY * targetOffsetPx,
      };
      onChangeShape(shape.id, {
        nodes: nextNodes,
        connectorStyle: Math.abs(newSag) > 1e-4 && shape.connectorStyle === 'straight' ? 'bezier' : shape.connectorStyle,
      });
    };

    return (
      <div className="size-pos-panel" aria-label="Tamaño y posición">
        <div className="sp-rail">
          <span className="sp-title">TAMAÑO Y POSICIÓN</span>
          <button className="sp-close" title="Cerrar Tamaño y posición" onClick={onClose}>×</button>
        </div>
        <div className="sp-table">
          <EditableRow label="X de inicio" value={fmtVal(x1, unit)} onCommit={(raw) => { const v = parseNumericInput(raw, unit); if (v !== null) updateNodeEndpoint(startIdx, v * pixelsPerUnit, n1.y); }} />
          <EditableRow label="Y de inicio" value={fmtVal(y1, unit)} onCommit={(raw) => { const v = parseNumericInput(raw, unit); if (v !== null) updateNodeEndpoint(startIdx, n1.x, v * pixelsPerUnit); }} />
          <EditableRow label="X de fin" value={fmtVal(x2, unit)} onCommit={(raw) => { const v = parseNumericInput(raw, unit); if (v !== null) updateNodeEndpoint(endIdx, v * pixelsPerUnit, n2.y); }} />
          <EditableRow label="Y de fin" value={fmtVal(y2, unit)} onCommit={(raw) => { const v = parseNumericInput(raw, unit); if (v !== null) updateNodeEndpoint(endIdx, n2.x, v * pixelsPerUnit); }} />
          <EditableRow label="Largo" value={fmtVal(chord, unit)} onCommit={(raw) => { const v = parseNumericInput(raw, unit); if (v !== null && v > 0) setLengthOrAngle(v, angleDeg); }} />
          <EditableRow label="Ángulo" value={fmtVal(angleDeg, 'grad')} onCommit={(raw) => { const v = parseNumericInput(raw, unit); if (v !== null) setLengthOrAngle(chord, v); }} />
          <EditableRow label="Alto" value={fmtVal(Math.abs(sagitta) < 1e-3 ? 0 : sagitta, unit)} onCommit={(raw) => { const v = parseNumericInput(raw, unit); if (v !== null) setSagitta(v); }} />
          {nodes.length > 2 && (
            <div className="sp-row sp-readonly">
              <span className="sp-label">{activeSegment !== null ? `Curva T${segIdx + 1}` : 'Total curva'}</span>
              <span className="sp-static">{fmtVal(activeSegment !== null ? segCurve : totalCurve, unit)}</span>
            </div>
          )}
        </div>
      </div>
    );
  }

  // 2D shape
  const pinOffset = (w: number, h: number): [number, number] => {
    switch (pinPos) {
      case 'top-left': return [0, 0];
      case 'bottom-left': return [0, h];
      case 'top-right': return [w, 0];
      case 'bottom-right': return [w, h];
      default: return [w / 2, h / 2];
    }
  };
  const [ox, oy] = pinOffset(shape.w, shape.h);
  const pinX = (shape.x + ox) / pixelsPerUnit;
  const pinY = (shape.y + oy) / pixelsPerUnit;
  const wVal = shape.w / pixelsPerUnit;
  const hVal = shape.h / pixelsPerUnit;

  return (
    <div className="size-pos-panel" aria-label="Tamaño y posición">
      <div className="sp-rail">
        <span className="sp-title">TAMAÑO Y POSICIÓN</span>
        <button className="sp-close" title="Cerrar Tamaño y posición" onClick={onClose}>×</button>
      </div>
      <div className="sp-table">
        <EditableRow label="X" value={fmtVal(pinX, unit)} onCommit={(raw) => { const v = parseNumericInput(raw, unit); if (v !== null) onChangeShape(shape.id, { x: v * pixelsPerUnit - ox }); }} />
        <EditableRow label="Y" value={fmtVal(pinY, unit)} onCommit={(raw) => { const v = parseNumericInput(raw, unit); if (v !== null) onChangeShape(shape.id, { y: v * pixelsPerUnit - oy }); }} />
        <EditableRow label="Ancho" value={fmtVal(wVal, unit)} onCommit={(raw) => { const v = parseNumericInput(raw, unit); if (v !== null && v > 0) { const nw = v * pixelsPerUnit; const [nox] = pinOffset(nw, shape.h); onChangeShape(shape.id, { w: nw, x: shape.x + ox - nox }); } }} />
        <EditableRow label="Alto" value={fmtVal(hVal, unit)} onCommit={(raw) => { const v = parseNumericInput(raw, unit); if (v !== null && v > 0) { const nh = v * pixelsPerUnit; const [, noy] = pinOffset(shape.w, nh); onChangeShape(shape.id, { h: nh, y: shape.y + oy - noy }); } }} />
        <EditableRow label="Ángulo" value={fmtVal(shape.rotation, 'grad')} onCommit={(raw) => { const v = parseNumericInput(raw, unit); if (v !== null) onChangeShape(shape.id, { rotation: v }); }} />
        <div className="sp-row">
          <span className="sp-label">Marcador</span>
          <select className="sp-select" value={pinPos} onChange={(e) => setPinPos(e.target.value as PinPos)}>
            <option value="center">Centro-centro</option>
            <option value="top-left">Arriba-izquierda</option>
            <option value="bottom-left">Abajo-izquierda</option>
            <option value="top-right">Arriba-derecha</option>
            <option value="bottom-right">Abajo-derecha</option>
          </select>
        </div>
      </div>
    </div>
  );
}
