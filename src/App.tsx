import { ChangeEvent, DragEvent, PointerEvent as ReactPointerEvent, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  connectorLengths,
  connectorPath,
  cubicPoint,
  DiagramShape,
  formatMeasure,
  Layer,
  makeNodes,
  niceStep,
  OrthogonalObstacle,
  Point,
  ShapeKind,
  splitCubic,
  toCentimeters,
  UNIT_OPTIONS,
  Unit,
} from './geometry';
import { SizePositionPanel } from './SizePositionPanel';

type Tool = 'select' | 'connector' | 'bezier' | 'hand' | 'text' | 'rect' | 'ellipse' | 'line' | 'pencil';
type Stencil = { name: string; kind: ShapeKind; fill: string; stroke: string };
type DragState =
  | { kind: 'move'; ids: string[]; start: Point; before: DiagramShape[] }
  | { kind: 'node'; id: string; nodeIndex: number; start: Point; before: DiagramShape[] }
  | { kind: 'handle'; id: string; nodeIndex: number; handle: 'in' | 'out'; before: DiagramShape[] }
  | { kind: 'segment'; id: string; segmentIndex: number; handle: 'bend' | 'cp1' | 'cp2'; start: Point; before: DiagramShape[] }
  | { kind: 'resize'; id: string; start: Point; before: DiagramShape[] }
  | { kind: 'pan'; start: Point; initial: Point }
  | { kind: 'draw'; shapeKind: 'rect' | 'ellipse' | 'connector'; start: Point; before: DiagramShape[]; shift: boolean };

const PAGE = { width: 1120, height: 760 };
const INITIAL_GRID_STEP_CM = 200;
const BASE_STENCILS: Array<{ group: string; items: Array<{ kind: ShapeKind; label: string; icon: string }> }> = [
  { group: 'Básicas', items: [{ kind: 'rect', label: 'Rectángulo', icon: '▰' }, { kind: 'rounded', label: 'Rectángulo redondeado', icon: '▢' }, { kind: 'ellipse', label: 'Elipse', icon: '◯' }, { kind: 'diamond', label: 'Rombo', icon: '◇' }, { kind: 'triangle', label: 'Triángulo', icon: '△' }, { kind: 'cloud', label: 'Nube', icon: '☁' }] },
  { group: 'Diagrama de flujo', items: [{ kind: 'terminator', label: 'Inicio / fin', icon: '▱' }, { kind: 'rect', label: 'Proceso', icon: '▭' }, { kind: 'diamond', label: 'Decisión', icon: '◇' }, { kind: 'document', label: 'Documento', icon: '▤' }, { kind: 'parallelogram', label: 'Entrada / salida', icon: '▱' }, { kind: 'cylinder', label: 'Datos', icon: '◉' }] },
  { group: 'Técnicas', items: [{ kind: 'rect', label: 'Componente', icon: '▣' }, { kind: 'ellipse', label: 'Nodo', icon: '◎' }, { kind: 'parallelogram', label: 'Canal', icon: '▱' }] },
];

const INITIAL_LAYERS: Layer[] = [
  { id: 'main', name: 'Diagrama', visible: true, locked: false },
  { id: 'notes', name: 'Anotaciones', visible: true, locked: false },
];

function starterDiagram(): DiagramShape[] {
  const start = { id: 'start', kind: 'ellipse' as ShapeKind, name: 'Salida', x: 38, y: 330, w: 84, h: 54, rotation: 0, fill: '#e7f4ed', stroke: '#55a98f', strokeWidth: 2, text: 'Salida', layerId: 'main' };
  const jumps = [
    { id: 'jump1', name: 'Salto 1 · vertical', x: 215, y: 205, fill: '#fff1d8', stroke: '#d49b48', text: '1' },
    { id: 'jump2', name: 'Salto 2 · oxer', x: 420, y: 390, fill: '#e9edff', stroke: '#7487d5', text: '2' },
    { id: 'jump3', name: 'Salto 3 · vertical', x: 625, y: 205, fill: '#fbe8e6', stroke: '#d8877b', text: '3' },
    { id: 'jump4', name: 'Salto 4 · oxer', x: 825, y: 390, fill: '#e7f4ed', stroke: '#55a98f', text: '4' },
  ].map((jump) => ({
    id: jump.id, kind: 'rounded' as ShapeKind, name: jump.name, x: jump.x, y: jump.y, w: 96, h: 32, rotation: 0,
    fill: jump.fill, stroke: jump.stroke, strokeWidth: 2, text: jump.text, layerId: 'main',
  }));
  const finish = { id: 'finish', kind: 'ellipse' as ShapeKind, name: 'Meta', x: 990, y: 330, w: 84, h: 54, rotation: 0, fill: '#e7f4ed', stroke: '#55a98f', strokeWidth: 2, text: 'Meta', layerId: 'main' };
  const route: DiagramShape = {
    id: 'course-route', kind: 'connector', name: 'Recorrido de entrenamiento', x: 0, y: 0, w: 0, h: 0, rotation: 0,
    fill: 'none', stroke: '#668d6f', strokeWidth: 3, text: '', layerId: 'main', connectorStyle: 'bezier', arrow: true, showMeasurement: true,
    nodes: makeNodes([
      { x: 80, y: 357 }, { x: 263, y: 221 }, { x: 468, y: 406 },
      { x: 673, y: 221 }, { x: 873, y: 406 }, { x: 1032, y: 357 },
    ], ['start', 'jump1', 'jump2', 'jump3', 'jump4', 'finish']),
  };
  return [route, start, ...jumps, finish];
}

function nextId(): string { return `s_${Math.random().toString(36).slice(2, 9)}`; }
function displayNumber(value: number): string { return Number(value.toFixed(2)).toString(); }

function Icon({ name, size = 17 }: { name: string; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true as const };
  const paths: Record<string, ReactNode> = {
    select: <><path d="m5 3 14 10-7 1-3 7L5 3Z" /><path d="m12 14 4 5" /></>,
    bezier: <><path d="M4 18c5-14 11 2 16-12" /><circle cx="4" cy="18" r="1.7" /><circle cx="20" cy="6" r="1.7" /></>,
    connector: <><path d="M4 18h6V6h10" /><circle cx="4" cy="18" r="1.5" /><circle cx="20" cy="6" r="1.5" /></>,
    hand: <><path d="M8 11V5a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-5a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v6c0 4-2 7-6 7h-1c-2 0-3-.8-4-2l-3-4a1.5 1.5 0 0 1 2-2l2 2" /></>,
    undo: <><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-2" /></>,
    redo: <><path d="m15 14 5-5-5-5" /><path d="M20 9H10a6 6 0 0 0 0 12h2" /></>,
    plus: <><path d="M12 5v14M5 12h14" /></>,
    minus: <path d="M5 12h14" />,
    grid: <><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M4 10h16M10 4v16M16 4v16M4 16h16" /></>,
    ruler: <><path d="M4 7h16v10H4z" /><path d="M8 7v4m4-4v2m4-2v4m-8 2v2m4-2v2m4-2v2" /></>,
    layers: <><path d="m12 3 9 5-9 5-9-5 9-5Z" /><path d="m3 12 9 5 9-5M3 16l9 5 9-5" /></>,
    trash: <><path d="M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3" /></>,
    copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" /></>,
    save: <><path d="M5 4h12l3 3v13H4V4h1Z" /><path d="M8 4v6h8V4M8 20v-6h8v6" /></>,
    download: <><path d="M12 3v12m-5-5 5 5 5-5" /><path d="M5 17v4h14v-4" /></>,
    search: <><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4 4" /></>,
    eye: <><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" /><circle cx="12" cy="12" r="2.5" /></>,
    lock: <><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></>,
    arrow: <><path d="M5 12h14m-6-6 6 6-6 6" /></>,
    close: <><path d="m6 6 12 12M18 6 6 18" /></>,
    file: <><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v5h5M9 13h6m-6 4h6" /></>,
    align: <><path d="M4 5h16M7 10h10M4 15h16M7 20h10" /></>,
    menu: <><path d="M4 6h16M4 12h16M4 18h16" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="m19.4 15 .1.1 1.2 1-1.6 2.8-1.5-.6a7.7 7.7 0 0 1-1.6.9l-.2 1.6h-3.2l-.2-1.6a7.7 7.7 0 0 1-1.6-.9l-1.5.6-1.6-2.8 1.2-1a7.2 7.2 0 0 1 0-1.9l-1.2-1 1.6-2.8 1.5.6a7.7 7.7 0 0 1 1.6-.9l.2-1.6h3.2l.2 1.6a7.7 7.7 0 0 1 1.6.9l1.5-.6 1.6 2.8-1.2 1a7.2 7.2 0 0 1 0 1.8Z" transform="translate(-1 -1) scale(.98)" /></>,
  };
  return <svg {...common}>{paths[name] ?? <circle cx="12" cy="12" r="7" />}</svg>;
}

function ShapeArtwork({ shape, selected, unit, pixelsPerUnit, obstacles }: { shape: DiagramShape; selected: boolean; unit: Unit; pixelsPerUnit: number; obstacles: OrthogonalObstacle[] }) {
  const { w, h, kind } = shape;
  if (kind === 'connector') {
    const nodes = shape.nodes ?? [];
    const d = connectorPath(nodes, shape.connectorStyle ?? 'straight', obstacles);
    const lengths = connectorLengths(nodes, shape.connectorStyle ?? 'straight', obstacles);
    const total = lengths.reduce((sum, length) => sum + length, 0);
    return <g className={`connector-art ${selected ? 'selected-art' : ''}`}>
      <path d={d} className="connector-hit" />
      <path d={d} className="connector-line" fill="none" stroke={shape.stroke} strokeWidth={shape.strokeWidth} markerEnd={shape.arrow ? 'url(#arrow-end)' : undefined} />
      {shape.text && nodes.length > 1 && <text x={(nodes[0].x + nodes[nodes.length - 1].x) / 2} y={(nodes[0].y + nodes[nodes.length - 1].y) / 2 - 12} className="connector-caption">{shape.text}</text>}
      {shape.showMeasurement && nodes.length > 1 && <>
        {lengths.map((length, index) => {
          const nodeA = nodes[index]; const nodeB = nodes[index + 1];
          const point = shape.connectorStyle === 'bezier' || shape.connectorStyle === 'curved'
            ? cubicPoint([nodeA, { x: nodeA.outX, y: nodeA.outY }, { x: nodeB.inX, y: nodeB.inY }, nodeB], 0.5)
            : { x: (nodeA.x + nodeB.x) / 2, y: (nodeA.y + nodeB.y) / 2 };
          return <text key={`measure-${index}`} x={point.x} y={point.y - 12} className="measure-label">{formatMeasure(length / pixelsPerUnit, unit)}</text>;
        })}
        <text x={(nodes[0].x + nodes[nodes.length - 1].x) / 2} y={(nodes[0].y + nodes[nodes.length - 1].y) / 2 + 22} className="measure-total">Σ {formatMeasure(total / pixelsPerUnit, unit)}</text>
      </>}
      <title>{shape.name}{shape.showMeasurement ? ` · ${formatMeasure(total / pixelsPerUnit, unit)}` : ''}</title>
    </g>;
  }
  const dashArray = shape.strokeDash === 'dash' ? '8 5' : shape.strokeDash === 'dot' ? '2 4' : shape.strokeDash === 'dashdot' ? '8 4 2 4' : undefined;
  const common = { fill: shape.fill, stroke: shape.stroke, strokeWidth: shape.strokeWidth, strokeDasharray: dashArray, opacity: shape.opacity ?? 1, vectorEffect: 'non-scaling-stroke' as const };
  let body: ReactNode;
  switch (kind) {
    case 'ellipse': body = <ellipse cx={w / 2} cy={h / 2} rx={w / 2} ry={h / 2} {...common} />; break;
    case 'diamond': body = <polygon points={`${w / 2},0 ${w},${h / 2} ${w / 2},${h} 0,${h / 2}`} {...common} />; break;
    case 'triangle': body = <polygon points={`${w / 2},0 ${w},${h} 0,${h}`} {...common} />; break;
    case 'parallelogram': body = <polygon points={`${w * 0.2},0 ${w},0 ${w * 0.8},${h} 0,${h}`} {...common} />; break;
    case 'document': body = <path d={`M0 0H${w}V${h * 0.8}Q${w * 0.75} ${h * 0.58} ${w * 0.5} ${h * 0.8}T0 ${h * 0.8}Z`} {...common} />; break;
    case 'cylinder': body = <><path d={`M0 ${h * 0.12}v${h * 0.76}c0 ${h * 0.16} ${w} ${h * 0.16} ${w} 0V${h * 0.12}`} {...common} /><ellipse cx={w / 2} cy={h * 0.12} rx={w / 2} ry={h * 0.12} {...common} /><path d={`M0 ${h * 0.12}c0 ${h * 0.16} ${w} ${h * 0.16} ${w} 0`} fill="none" stroke={shape.stroke} strokeWidth={shape.strokeWidth} /></>; break;
    case 'cloud': body = <path d={`M${w * 0.2} ${h * 0.78}C${w * -0.02} ${h * 0.75} ${w * 0.02} ${h * 0.48} ${w * 0.2} ${h * 0.43}C${w * 0.17} ${h * 0.15} ${w * 0.48} ${h * 0.09} ${w * 0.59} ${h * 0.28}C${w * 0.79} ${h * 0.03} ${w * 1.04} ${h * 0.28} ${w * 0.88} ${h * 0.46}C${w * 1.1} ${h * 0.62} ${w * 0.96} ${h * 0.87} ${w * 0.77} ${h * 0.8}C${w * 0.6} ${h * 0.98} ${w * 0.39} ${h * 0.92} ${w * 0.32} ${h * 0.8}Z`} {...common} />; break;
    case 'terminator': body = <rect x="0" y="0" width={w} height={h} rx={h / 2} {...common} />; break;
    case 'rounded': body = <rect x="0" y="0" width={w} height={h} rx={shape.cornerRadius ?? 12} {...common} />; break;
    default: body = <rect x="0" y="0" width={w} height={h} rx="4" {...common} />;
  }
  const lines = shape.text.split('\n');
  return <g transform={`translate(${shape.x} ${shape.y}) rotate(${shape.rotation} ${w / 2} ${h / 2})`} className={selected ? 'shape-selected' : ''}>
    {selected && <rect x="-5" y="-5" width={w + 10} height={h + 10} rx="5" className="selection-outline" />}
    {body}
    <g transform={`rotate(${shape.textRotation ?? 0} ${w / 2} ${h / 2})`}>
    <text x={shape.textAlign === 'left' ? 8 : shape.textAlign === 'right' ? w - 8 : w / 2} y={shape.verticalAlign === 'top' ? 8 : shape.verticalAlign === 'bottom' ? h - 8 : h / 2} className="shape-label" textAnchor={shape.textAlign === 'left' ? 'start' : shape.textAlign === 'right' ? 'end' : 'middle'} dominantBaseline={shape.verticalAlign === 'top' ? 'hanging' : shape.verticalAlign === 'bottom' ? 'auto' : 'central'} fontSize={shape.fontSize ?? Math.min(16, Math.max(12, h / 4))} fontFamily={shape.fontFamily ?? 'Arial'} fontWeight={shape.bold ? 700 : 400} fontStyle={shape.italic ? 'italic' : 'normal'} textDecoration={[shape.underline ? 'underline' : '', shape.strike ? 'line-through' : ''].filter(Boolean).join(' ') || 'none'} fill={shape.textColor ?? '#3e4859'} opacity={shape.opacity ?? 1}>
      {lines.slice(0, 3).map((line, index) => <tspan key={index} x={w / 2} dy={index === 0 ? `${-(lines.length - 1) * 0.58}em` : '1.16em'}>{line}</tspan>)}
    </text>
    </g>
    {selected && <><rect x={w - 5} y={h - 5} width="10" height="10" rx="2" className="resize-handle" /><circle cx={w / 2} cy="-16" r="4" className="rotate-handle" /></>}
  </g>;
}

function downloadBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
}

export default function App() {
  const [shapes, setShapes] = useState<DiagramShape[]>(starterDiagram);
  const [documentTitle, setDocumentTitle] = useState('Recorrido hípico');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [layers, setLayers] = useState<Layer[]>(INITIAL_LAYERS);
  const [unit, setUnit] = useState<Unit>('m');
  const [pixelsPerCm, setPixelsPerCm] = useState(0.1);
  const [gridStepCm, setGridStepCm] = useState(INITIAL_GRID_STEP_CM);
  const [gridVisible, setGridVisible] = useState(true);
  const [rulersVisible, setRulersVisible] = useState(true);
  const [snapGrid, setSnapGrid] = useState(true);
  const [snapObjects, setSnapObjects] = useState(true);
  const [snapConnections, setSnapConnections] = useState(true);
  const [zoom, setZoom] = useState(0.74);
  const [pan, setPan] = useState<Point>({ x: 110, y: 66 });
  const [tool, setTool] = useState<Tool>('select');
  const [draftNodes, setDraftNodes] = useState<Array<Point & { attached?: string }>>([]);
  const [draftStyle, setDraftStyle] = useState<'straight' | 'orthogonal' | 'curved'>('orthogonal');
  const [activeLayer, setActiveLayer] = useState('main');
  const [activeTab, setActiveTab] = useState('Formas');
  const [search, setSearch] = useState('');
  const [showMeasurements, setShowMeasurements] = useState(true);
  const [ribbonTab, setRibbonTab] = useState('Inicio');
  const [activeSegment, setActiveSegment] = useState<number | null>(null);
  const [leftPanelVisible, setLeftPanelVisible] = useState(true);
  const [inspectorVisible, setInspectorVisible] = useState(true);
  const [sizePosVisible, setSizePosVisible] = useState(true);
  const [showDataLabels, setShowDataLabels] = useState(false);
  const [clipboard, setClipboard] = useState<DiagramShape[]>([]);
  const [paintFormat, setPaintFormat] = useState<DiagramShape | null>(null);
  const [paintFormatMultiple, setPaintFormatMultiple] = useState(false);
  const [geometryMenuOpen, setGeometryMenuOpen] = useState(false);
  const [findText, setFindText] = useState('');
  const [drawPreview, setDrawPreview] = useState<DiagramShape | null>(null);
  const [stencils, setStencils] = useState<Stencil[]>(() => {
    try { return JSON.parse(localStorage.getItem('trama-stencils') ?? '[]') as Stencil[]; } catch { return []; }
  });
  const [undoStack, setUndoStack] = useState<DiagramShape[][]>([]);
  const [redoStack, setRedoStack] = useState<DiagramShape[][]>([]);
  const [status, setStatus] = useState('Todos los cambios guardados');
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [activeNodeIndex, setActiveNodeIndex] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const spaceRef = useRef(false);

  const selected = useMemo(() => shapes.filter((shape) => selectedIds.includes(shape.id)), [shapes, selectedIds]);
  const visibleShapes = useMemo(() => shapes.filter((shape) => layers.find((layer) => layer.id === shape.layerId)?.visible !== false).map((shape) => ({ ...shape, opacity: (shape.opacity ?? 1) * (layers.find((layer) => layer.id === shape.layerId)?.opacity ?? 1) })), [shapes, layers]);
  const activeShape = selected.length === 1 ? selected[0] : null;
  const pixelsPerUnit = pixelsPerCm * toCentimeters(1, unit);
  const gridSpacing = Math.max(0.1, gridStepCm * pixelsPerCm);
  const rulerStepUnits = niceStep(72 / (pixelsPerUnit * zoom));
  const rulerStepPixels = rulerStepUnits * pixelsPerUnit * zoom;
  const routeObstacles = useMemo(() => visibleShapes.filter((shape) => shape.kind !== 'connector').map((shape) => ({
    id: shape.id, x: shape.x, y: shape.y, w: shape.w, h: shape.h, rotation: shape.rotation,
  })), [visibleShapes]);

  const checkpoint = useCallback((before = shapes) => {
    setUndoStack((history) => [...history.slice(-79), before]);
    setRedoStack([]);
    setStatus('Cambios sin guardar');
  }, [shapes]);

  const commit = useCallback((next: DiagramShape[]) => {
    checkpoint(shapes);
    setShapes(next);
  }, [checkpoint, shapes]);

  const worldPoint = useCallback((event: { clientX: number; clientY: number }): Point => {
    const bounds = svgRef.current?.getBoundingClientRect();
    if (!bounds) return { x: 0, y: 0 };
    return { x: (event.clientX - bounds.left - pan.x) / zoom, y: (event.clientY - bounds.top - pan.y) / zoom };
  }, [pan, zoom]);

  const snapPosition = useCallback((point: Point, exclude: string[] = []): Point => {
    let { x, y } = point;
    if (snapGrid) {
      x = Math.round(x / gridSpacing) * gridSpacing;
      y = Math.round(y / gridSpacing) * gridSpacing;
    }
    if (snapObjects) {
      const threshold = 10 / zoom;
      const others = visibleShapes.filter((shape) => shape.kind !== 'connector' && !exclude.includes(shape.id));
      for (const shape of others) {
        const xTargets = [shape.x, shape.x + shape.w / 2, shape.x + shape.w];
        const yTargets = [shape.y, shape.y + shape.h / 2, shape.y + shape.h];
        for (const target of xTargets) if (Math.abs(point.x - target) < threshold) x = target;
        for (const target of yTargets) if (Math.abs(point.y - target) < threshold) y = target;
      }
    }
    return { x, y };
  }, [gridSpacing, snapGrid, snapObjects, visibleShapes, zoom]);

  const anchorFor = useCallback((point: Point): { point: Point; id?: string } => {
    if (!snapConnections) return { point: snapPosition(point) };
    let nearest: { point: Point; id: string; distance: number } | null = null;
    for (const shape of visibleShapes) {
      if (shape.kind === 'connector') continue;
      const candidates = [
        { x: shape.x + shape.w / 2, y: shape.y },
        { x: shape.x + shape.w, y: shape.y + shape.h / 2 },
        { x: shape.x + shape.w / 2, y: shape.y + shape.h },
        { x: shape.x, y: shape.y + shape.h / 2 },
      ];
      const inside = point.x >= shape.x && point.x <= shape.x + shape.w && point.y >= shape.y && point.y <= shape.y + shape.h;
      for (const candidate of candidates) {
        const distance = Math.hypot(candidate.x - point.x, candidate.y - point.y);
        if ((distance < 28 / zoom || inside) && (!nearest || distance < nearest.distance)) nearest = { point: candidate, id: shape.id, distance };
      }
    }
    return nearest ? { point: nearest.point, id: nearest.id } : { point: snapPosition(point) };
  }, [snapConnections, visibleShapes, snapPosition, zoom]);

  const createShape = useCallback((kind: ShapeKind, point?: Point, stencil?: Stencil) => {
    const at = point ?? { x: 180 + Math.random() * 140, y: 160 + Math.random() * 100 };
    const position = snapPosition({ x: at.x - 62, y: at.y - 38 });
    const fill = stencil?.fill ?? (kind === 'connector' ? 'none' : '#e8edff');
    const stroke = stencil?.stroke ?? (kind === 'connector' ? '#77849a' : '#7788ca');
    const shape: DiagramShape = {
      id: nextId(), kind, name: stencil?.name ?? (kind === 'connector' ? 'Conector' : 'Forma'), x: position.x, y: position.y,
      w: kind === 'diamond' || kind === 'cloud' ? 126 : 124, h: kind === 'diamond' ? 94 : 72, rotation: 0,
      fill, stroke, strokeWidth: 2, text: kind === 'connector' ? '' : (stencil?.name ?? (kind === 'diamond' ? 'Decisión' : kind === 'terminator' ? 'Inicio / fin' : kind === 'ellipse' ? 'Evento' : 'Texto')),
      layerId: activeLayer,
    };
    commit([...shapes, shape]);
    setSelectedIds([shape.id]);
    setActiveNodeIndex(null);
    setActiveSegment(null);
    setTool('select');
  }, [activeLayer, commit, shapes, snapPosition]);

  const addConnector = useCallback((rawPoints: Array<Point & { attached?: string }>, style: 'straight' | 'orthogonal' | 'curved' | 'bezier') => {
    if (rawPoints.length < 2) return;
    const points = rawPoints.map((point) => point);
    const nodes = makeNodes(points, points.map((point) => point.attached));
    const connector: DiagramShape = {
      id: nextId(), kind: 'connector', name: style === 'bezier' ? 'Curva Bézier' : 'Conector', x: 0, y: 0, w: 0, h: 0,
      rotation: 0, fill: 'none', stroke: '#738198', strokeWidth: 2, text: '', layerId: activeLayer,
      nodes, connectorStyle: style, arrow: true, showMeasurement: style === 'bezier' && showMeasurements,
    };
    commit([...shapes, connector]);
    setSelectedIds([connector.id]);
    setActiveNodeIndex(null);
    setActiveSegment(null);
    setDraftNodes([]);
    setStatus('Conector añadido');
  }, [activeLayer, commit, shapes, showMeasurements]);

  const onCanvasClick = (event: React.MouseEvent<SVGSVGElement>) => {
    const target = event.target as Element;
    const shapeElement = target.closest('[data-shape]');
    const point = worldPoint(event);
    const targetId = shapeElement?.getAttribute('data-shape');
    if (paintFormat && targetId) { applyPaintFormat(targetId); return; }
    if (tool === 'text') {
      if (targetId) {
        const shape = shapes.find((item) => item.id === targetId);
        if (shape) { setSelectedIds([shape.id]); const value = window.prompt('Editar texto de la forma:', shape.text); if (value !== null) commit(shapes.map((item) => item.id === shape.id ? { ...item, text: value } : item)); }
      } else {
        const shape: DiagramShape = { id: nextId(), kind: 'rect', name: 'Cuadro de texto', x: point.x, y: point.y, w: 180, h: 48, rotation: 0, fill: 'none', stroke: 'none', strokeWidth: 0, text: 'Texto', layerId: activeLayer };
        commit([...shapes, shape]); setSelectedIds([shape.id]); setTool('select');
      }
      return;
    }
    if (tool === 'connector' || tool === 'bezier') {
      const snapped = anchorFor(point);
      if (tool === 'connector') {
        if (draftNodes.length === 0) setDraftNodes([{ ...snapped.point, attached: snapped.id }]);
        else {
          const start = draftNodes[0];
          addConnector([start, { ...snapped.point, attached: snapped.id }], draftStyle);
        }
      } else {
        setDraftNodes((nodes) => [...nodes, { ...snapped.point, attached: snapped.id }]);
      }
      event.stopPropagation();
      return;
    }
    if (tool === 'select' && !shapeElement && !event.ctrlKey && !event.metaKey) { setSelectedIds([]); setActiveSegment(null); setActiveNodeIndex(null); }
  };

  const splitSelectedSegment = (id: string, segmentIndex: number, at: Point) => {
    const shape = shapes.find((item) => item.id === id);
    if (!shape?.nodes || segmentIndex < 0 || segmentIndex >= shape.nodes.length - 1) return;
    const start = shape.nodes[segmentIndex];
    const end = shape.nodes[segmentIndex + 1];
    const cubic: [Point, Point, Point, Point] = [
      { x: start.x, y: start.y }, { x: start.outX, y: start.outY },
      { x: end.inX, y: end.inY }, { x: end.x, y: end.y },
    ];
    let bestT = 0.5;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let sample = 1; sample < 100; sample += 1) {
      const t = sample / 100;
      const point = cubicPoint(cubic, t);
      const distance = Math.hypot(point.x - at.x, point.y - at.y);
      if (distance < bestDistance) { bestDistance = distance; bestT = t; }
    }
    const [left, right] = splitCubic(cubic, bestT);
    const nodes = [...shape.nodes];
    nodes[segmentIndex] = { ...start, outX: left[1].x, outY: left[1].y };
    nodes[segmentIndex + 1] = { ...end, inX: right[2].x, inY: right[2].y };
    nodes.splice(segmentIndex + 1, 0, {
      ...left[3], inX: left[2].x, inY: left[2].y, outX: right[1].x, outY: right[1].y,
      smooth: false,
    });
    commit(shapes.map((item) => item.id === id ? { ...item, nodes } : item));
    setSelectedIds([id]);
    setActiveNodeIndex(segmentIndex + 1);
    setActiveSegment(segmentIndex);
  };

  const onCanvasDoubleClick = (event: React.MouseEvent<SVGSVGElement>) => {
    const target = event.target as Element;
    const segment = target.closest('[data-segment]');
    if (segment) {
      const id = segment.getAttribute('data-shape');
      const index = Number(segment.getAttribute('data-segment'));
      if (id && Number.isInteger(index)) splitSelectedSegment(id, index, worldPoint(event));
      return;
    }
    if (tool === 'bezier' && draftNodes.length >= 2) addConnector(draftNodes, 'bezier');
    if (tool === 'connector' && draftNodes.length >= 1) setDraftNodes([]);
  };

  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    const point = worldPoint(event);
    if (event.button === 1 || spaceRef.current || tool === 'hand') {
      dragRef.current = { kind: 'pan', start: { x: event.clientX, y: event.clientY }, initial: pan };
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }
    const target = event.target as Element;
    const element = target.closest('[data-shape]');
    if (!element && (tool === 'rect' || tool === 'ellipse' || tool === 'line')) {
      const shapeKind = tool === 'line' ? 'connector' : tool;
      dragRef.current = { kind: 'draw', shapeKind, start: point, before: shapes, shift: event.shiftKey };
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }
    if (!element || tool !== 'select') return;
    const id = element.getAttribute('data-shape');
    if (!id) return;
    const item = shapes.find((shape) => shape.id === id);
    if (!item || layers.find((layer) => layer.id === item.layerId)?.locked) return;
    if (!selectedIds.includes(id)) { setActiveNodeIndex(null); setActiveSegment(null); }
    const isMulti = event.ctrlKey || event.metaKey || event.shiftKey;
    const deselecting = isMulti && selectedIds.includes(id);
    if (deselecting) {
      setSelectedIds(selectedIds.filter((selectedId) => selectedId !== id));
      return;
    }
    const groupIds = item.groupId ? shapes.filter((shape) => shape.groupId === item.groupId).map((shape) => shape.id) : [id];
    const nextSelection = isMulti ? [...new Set([...selectedIds, ...groupIds])] : selectedIds.includes(id) ? selectedIds : groupIds;
    setSelectedIds(nextSelection);
    if (item.kind === 'connector') {
      dragRef.current = { kind: 'move', ids: [id], start: point, before: shapes };
    } else {
      const movingIds = nextSelection.includes(id) ? nextSelection : [id];
      dragRef.current = { kind: 'move', ids: movingIds, start: point, before: shapes };
    }
    checkpoint(shapes);
    event.currentTarget.setPointerCapture(event.pointerId);
    event.stopPropagation();
  };

  const onPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    if (drag.kind === 'pan') {
      setPan({ x: drag.initial.x + event.clientX - drag.start.x, y: drag.initial.y + event.clientY - drag.start.y });
      return;
    }
    const point = worldPoint(event);
    if (drag.kind === 'draw') {
      let end = point;
      if (drag.shift && drag.shapeKind !== 'connector') {
        const side = Math.max(Math.abs(point.x - drag.start.x), Math.abs(point.y - drag.start.y));
        end = { x: drag.start.x + Math.sign(point.x - drag.start.x || 1) * side, y: drag.start.y + Math.sign(point.y - drag.start.y || 1) * side };
      }
      if (drag.shapeKind === 'connector') {
        setDrawPreview({ id: 'preview', kind: 'connector', name: 'Línea', x: 0, y: 0, w: 0, h: 0, rotation: 0, fill: 'none', stroke: '#7788ca', strokeWidth: 2, text: '', layerId: activeLayer, nodes: makeNodes([drag.start, end]), connectorStyle: 'straight' });
      } else {
        setDrawPreview({ id: 'preview', kind: drag.shapeKind, name: drag.shapeKind === 'ellipse' ? 'Elipse' : 'Rectángulo', x: Math.min(drag.start.x, end.x), y: Math.min(drag.start.y, end.y), w: Math.max(1, Math.abs(end.x - drag.start.x)), h: Math.max(1, Math.abs(end.y - drag.start.y)), rotation: 0, fill: '#e8edff', stroke: '#7788ca', strokeWidth: 2, text: '', layerId: activeLayer });
      }
      return;
    }
    if (drag.kind === 'move') {
      let dx = point.x - drag.start.x;
      let dy = point.y - drag.start.y;
      if (snapGrid && drag.ids.length === 1) {
        const original = drag.before.find((shape) => shape.id === drag.ids[0]);
        if (original && original.kind !== 'connector') {
          const snapped = snapPosition({ x: original.x + dx, y: original.y + dy }, drag.ids);
          dx = snapped.x - original.x;
          dy = snapped.y - original.y;
        }
      }
      const movedIds = new Set(drag.ids);
      setShapes(drag.before.map((shape) => {
        if (movedIds.has(shape.id)) {
          if (shape.kind === 'connector' && shape.nodes) return { ...shape, nodes: shape.nodes.map((node) => ({ ...node, x: node.x + dx, y: node.y + dy, inX: node.inX + dx, inY: node.inY + dy, outX: node.outX + dx, outY: node.outY + dy, attached: undefined })) };
          return { ...shape, x: shape.x + dx, y: shape.y + dy };
        }
        if (shape.kind === 'connector' && shape.nodes) {
          return { ...shape, nodes: shape.nodes.map((node) => node.attached && movedIds.has(node.attached)
            ? { ...node, x: node.x + dx, y: node.y + dy, inX: node.inX + dx, inY: node.inY + dy, outX: node.outX + dx, outY: node.outY + dy }
            : node) };
        }
        return shape;
      }));
      return;
    }
    if (drag.kind === 'node') {
      const dx = point.x - drag.start.x;
      const dy = point.y - drag.start.y;
      setShapes(drag.before.map((shape) => shape.id === drag.id && shape.nodes
        ? { ...shape, nodes: shape.nodes.map((node, index) => index === drag.nodeIndex ? { ...node, x: node.x + dx, y: node.y + dy, inX: node.inX + dx, inY: node.inY + dy, outX: node.outX + dx, outY: node.outY + dy } : node) }
        : shape));
      return;
    }
    if (drag.kind === 'handle') {
      setShapes(drag.before.map((shape) => {
        if (shape.id !== drag.id || !shape.nodes) return shape;
        const nodes = shape.nodes.map((node, index) => {
          if (index !== drag.nodeIndex) return node;
          const moved = { ...node, [drag.handle === 'in' ? 'inX' : 'outX']: point.x, [drag.handle === 'in' ? 'inY' : 'outY']: point.y };
          if (!(event.shiftKey || node.smooth)) return moved;
          const opposite = drag.handle === 'in' ? 'out' : 'in';
          const dx = point.x - node.x; const dy = point.y - node.y;
          return { ...moved, [`${opposite}X`]: node.x - dx, [`${opposite}Y`]: node.y - dy } as typeof node;
        });
        return { ...shape, nodes };
      }));
      return;
    }
    if (drag.kind === 'segment') {
      setShapes(drag.before.map((shape) => {
        if (shape.id !== drag.id || !shape.nodes || drag.segmentIndex >= shape.nodes.length - 1) return shape;
        const nodes = [...shape.nodes];
        const start = nodes[drag.segmentIndex];
        const end = nodes[drag.segmentIndex + 1];
        if (drag.handle === 'cp1') nodes[drag.segmentIndex] = { ...start, outX: point.x, outY: point.y };
        else if (drag.handle === 'cp2') nodes[drag.segmentIndex + 1] = { ...end, inX: point.x, inY: point.y };
        else {
          const dx = (point.x - drag.start.x) / 0.75;
          const dy = (point.y - drag.start.y) / 0.75;
          nodes[drag.segmentIndex] = { ...start, outX: start.outX + dx, outY: start.outY + dy };
          nodes[drag.segmentIndex + 1] = { ...end, inX: end.inX + dx, inY: end.inY + dy };
        }
        return { ...shape, nodes };
      }));
      return;
    }
    const original = drag.before.find((shape) => shape.id === drag.id);
    if (!original) return;
    setShapes(drag.before.map((shape) => shape.id === drag.id ? { ...shape, w: Math.max(36, original.w + point.x - drag.start.x), h: Math.max(30, original.h + point.y - drag.start.y) } : shape));
  };

  const onPointerUp = (event: ReactPointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (drag?.kind === 'pan') { dragRef.current = null; return; }
    if (drag?.kind === 'draw') {
      if (drawPreview) {
        const shape = { ...drawPreview, id: nextId(), layerId: activeLayer };
        commit([...shapes, shape]); setSelectedIds([shape.id]);
      }
      setDrawPreview(null); setTool('select'); dragRef.current = null;
      try { event.currentTarget.releasePointerCapture(event.pointerId); } catch { /* pointer capture can end with the browser gesture */ }
      return;
    }
    dragRef.current = null;
    try { event.currentTarget.releasePointerCapture(event.pointerId); } catch { /* pointer capture can end with the browser gesture */ }
  };

  const startNodeDrag = (event: ReactPointerEvent<SVGCircleElement>, id: string, nodeIndex: number) => {
    event.stopPropagation();
    const start = worldPoint(event);
    setActiveNodeIndex(nodeIndex);
    checkpoint(shapes);
    dragRef.current = { kind: 'node', id, nodeIndex, start, before: shapes };
    const svg = svgRef.current;
    if (svg) svg.setPointerCapture(event.pointerId);
  };

  const startSegmentDrag = (event: ReactPointerEvent<SVGPathElement | SVGCircleElement>, id: string, segmentIndex: number, handle: 'bend' | 'cp1' | 'cp2') => {
    event.stopPropagation();
    const start = worldPoint(event);
    checkpoint(shapes);
    setSelectedIds([id]);
    setActiveSegment(segmentIndex);
    const svg = svgRef.current;
    if (!svg) return;
    dragRef.current = { kind: 'segment', id, segmentIndex, handle, start, before: shapes };
    svg.setPointerCapture(event.pointerId);
  };

  const straightenSegment = (shape: DiagramShape, index: number) => {
    if (!shape.nodes || index < 0 || index >= shape.nodes.length - 1) return;
    const nodes = [...shape.nodes];
    const start = nodes[index]; const end = nodes[index + 1];
    nodes[index] = { ...start, outX: start.x + (end.x - start.x) / 3, outY: start.y + (end.y - start.y) / 3 };
    nodes[index + 1] = { ...end, inX: start.x + (end.x - start.x) * 2 / 3, inY: start.y + (end.y - start.y) * 2 / 3 };
    changeShape(shape.id, { nodes });
  };

  const changeShape = (id: string, patch: Partial<DiagramShape>) => commit(shapes.map((shape) => shape.id === id ? { ...shape, ...patch } : shape));
  const updateMeasure = (key: 'x' | 'y' | 'w' | 'h', value: number) => {
    if (!activeShape) return;
    const pixels = value * pixelsPerUnit;
    changeShape(activeShape.id, { [key]: key === 'w' || key === 'h' ? Math.max(1, pixels) : pixels });
  };

  const undo = useCallback(() => {
    if (undoStack.length === 0) return;
    setRedoStack([...redoStack, shapes]);
    setShapes(undoStack[undoStack.length - 1]);
    setUndoStack(undoStack.slice(0, -1));
  }, [redoStack, shapes, undoStack]);
  const redo = useCallback(() => {
    if (redoStack.length === 0) return;
    setUndoStack([...undoStack, shapes]);
    setShapes(redoStack[redoStack.length - 1]);
    setRedoStack(redoStack.slice(0, -1));
  }, [redoStack, shapes, undoStack]);

  const updateSelection = (patch: Partial<DiagramShape>) => {
    if (!selectedIds.length) return;
    commit(shapes.map((shape) => selectedIds.includes(shape.id) ? { ...shape, ...patch } : shape));
  };
  const copySelected = () => { if (selected.length) setClipboard(selected.map((shape) => ({ ...shape }))); };
  const cutSelected = () => { if (!selected.length) return; setClipboard(selected.map((shape) => ({ ...shape }))); deleteSelected(); };
  const pasteClipboard = (samePlace = false) => {
    if (!clipboard.length) return;
    const copies = clipboard.map((shape) => ({ ...shape, id: nextId(), x: shape.x + (samePlace ? 0 : 24), y: shape.y + (samePlace ? 0 : 24), nodes: shape.nodes?.map((node) => ({ ...node, x: node.x + (samePlace ? 0 : 24), y: node.y + (samePlace ? 0 : 24), inX: node.inX + (samePlace ? 0 : 24), inY: node.inY + (samePlace ? 0 : 24), outX: node.outX + (samePlace ? 0 : 24), outY: node.outY + (samePlace ? 0 : 24) })) }));
    commit([...shapes, ...copies]); setSelectedIds(copies.map((shape) => shape.id));
  };
  const togglePaintFormat = (multi = false) => {
    if (paintFormat) { setPaintFormat(null); setPaintFormatMultiple(false); return; }
    if (!activeShape) return;
    setPaintFormat({ ...activeShape }); setPaintFormatMultiple(multi);
  };
  const applyPaintFormat = (id: string) => {
    if (!paintFormat) return;
    const { fill, stroke, strokeWidth, strokeDash, fontFamily, fontSize, bold, italic, underline, strike, textColor } = paintFormat;
    commit(shapes.map((shape) => shape.id === id ? { ...shape, fill, stroke, strokeWidth, strokeDash, fontFamily, fontSize, bold, italic, underline, strike, textColor } : shape));
    setSelectedIds([id]);
    if (!paintFormatMultiple) setPaintFormat(null);
  };
  const pasteAtSamePosition = () => pasteClipboard(true);
  const findAndSelect = (query: string) => {
    const q = query.trim().toLocaleLowerCase();
    if (!q) return;
    const match = shapes.find((shape) => `${shape.name} ${shape.text}`.toLocaleLowerCase().includes(q));
    if (!match) { window.alert('No se encontró texto ni número coincidente.'); return; }
    setSelectedIds([match.id]);
    setPan({ x: Math.max(50, 450 - (match.x + match.w / 2) * zoom), y: Math.max(40, 300 - (match.y + match.h / 2) * zoom) });
    setTool('select');
  };
  const replaceSelectedKind = (kind: ShapeKind) => {
    if (!selected.length) return;
    commit(shapes.map((shape) => selectedIds.includes(shape.id) && shape.kind !== 'connector' ? { ...shape, kind, name: shape.name } : shape));
  };
  const deleteSelected = () => {
    if (selectedIds.length === 0) return;
    commit(shapes.filter((shape) => !selectedIds.includes(shape.id)));
    setSelectedIds([]);
  };
  const duplicateSelected = () => {
    if (!selected.length) return;
    const idMap = new Map(selected.map((shape) => [shape.id, nextId()]));
    const copies = selected.map((shape) => ({ ...shape, id: idMap.get(shape.id)!, x: shape.x + 24, y: shape.y + 24, nodes: shape.nodes?.map((node) => ({ ...node, x: node.x + 24, y: node.y + 24, inX: node.inX + 24, inY: node.inY + 24, outX: node.outX + 24, outY: node.outY + 24, attached: undefined })) }));
    commit([...shapes, ...copies]); setSelectedIds(copies.map((shape) => shape.id));
  };
  const groupSelected = () => {
    if (selected.length < 2) return;
    const groupId = nextId();
    commit(shapes.map((shape) => selectedIds.includes(shape.id) ? { ...shape, groupId } : shape));
  };
  const ungroupSelected = () => commit(shapes.map((shape) => selectedIds.includes(shape.id) ? { ...shape, groupId: undefined } : shape));
  const alignSelected = (direction: 'left' | 'center' | 'top') => {
    if (selected.length < 2) return;
    const anchor = direction === 'left' ? Math.min(...selected.map((shape) => shape.x)) : direction === 'top' ? Math.min(...selected.map((shape) => shape.y)) : selected.reduce((sum, shape) => sum + shape.x + shape.w / 2, 0) / selected.length;
    commit(shapes.map((shape) => {
      if (!selectedIds.includes(shape.id) || shape.kind === 'connector') return shape;
      return direction === 'left' ? { ...shape, x: anchor } : direction === 'top' ? { ...shape, y: anchor } : { ...shape, x: anchor - shape.w / 2 };
    }));
  };
  const reorder = (front: boolean) => {
    const picked = shapes.filter((shape) => selectedIds.includes(shape.id));
    const rest = shapes.filter((shape) => !selectedIds.includes(shape.id));
    commit(front ? [...rest, ...picked] : [...picked, ...rest]);
  };
  const distributeSelected = () => {
    if (selected.length < 3) return;
    const ordered = [...selected].filter((shape) => shape.kind !== 'connector').sort((a, b) => a.x - b.x);
    if (ordered.length < 3) return;
    const first = ordered[0]; const last = ordered[ordered.length - 1];
    const gap = (last.x - first.x) / (ordered.length - 1);
    const positions = new Map(ordered.slice(1, -1).map((shape, index) => [shape.id, first.x + gap * (index + 1)]));
    commit(shapes.map((shape) => positions.has(shape.id) ? { ...shape, x: positions.get(shape.id)! } : shape));
  };

  const saveProject = () => {
    const project = { format: 'trama-diagram', version: 2, title: documentTitle, unit, pixelsPerCm, gridStepCm, gridVisible, rulersVisible, snapGrid, snapObjects, snapConnections, layers, shapes };
    downloadBlob('diagrama.trama.json', new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' }));
    setStatus('Proyecto guardado');
  };
  const newDocument = () => {
    checkpoint(shapes);
    setShapes(starterDiagram()); setSelectedIds([]); setDocumentTitle('Recorrido hípico'); setStatus('Diagrama nuevo');
  };
  const exportCsv = () => {
    const rows = [['Conector', 'Tramo', `Longitud (${unit})`]];
    for (const shape of shapes.filter((item) => item.kind === 'connector' && item.nodes)) {
      connectorLengths(shape.nodes!, shape.connectorStyle ?? 'straight', routeObstacles).forEach((length, index) => {
        rows.push([shape.name, String(index + 1), formatMeasure(length / pixelsPerUnit, unit)]);
      });
    }
    rows.push(['TOTAL', '', formatMeasure(shapes.filter((item) => item.kind === 'connector' && item.nodes)
      .reduce((sum, item) => sum + connectorLengths(item.nodes!, item.connectorStyle ?? 'straight', routeObstacles).reduce((a, b) => a + b, 0), 0) / pixelsPerUnit, unit)]);
    const csv = rows.map((row) => row.map((field) => `"${field.replaceAll('"', '""')}"`).join(',')).join('\\r\\n');
    downloadBlob('medidas-tramos.csv', new Blob([`\\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }));
  };
  const setUnitAndScale = (nextUnit: Unit) => {
    const currentScale = pixelsPerUnit;
    setUnit(nextUnit);
    setPixelsPerCm(currentScale / toCentimeters(1, nextUnit));
  };
  const openProject = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onerror = () => window.alert('No se pudo leer el archivo seleccionado.');
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result)) as { shapes?: DiagramShape[]; title?: string; unit?: Unit; pixelsPerCm?: number; pageScale?: number; gridStepCm?: number; gridVisible?: boolean; rulersVisible?: boolean; snapGrid?: boolean; snapObjects?: boolean; snapConnections?: boolean; layers?: Layer[] };
        if (!Array.isArray(data.shapes)) throw new Error('El archivo no contiene un diagrama válido.');
        checkpoint(shapes);
        setShapes(data.shapes);
        if (typeof data.title === 'string') setDocumentTitle(data.title);
        if (data.unit && UNIT_OPTIONS.includes(data.unit)) setUnit(data.unit);
        if (typeof data.pixelsPerCm === 'number' && Number.isFinite(data.pixelsPerCm) && data.pixelsPerCm > 0) setPixelsPerCm(data.pixelsPerCm);
        else if (typeof data.pageScale === 'number' && Number.isFinite(data.pageScale) && data.pageScale > 0) setPixelsPerCm(1 / data.pageScale);
        if (typeof data.gridStepCm === 'number' && Number.isFinite(data.gridStepCm) && data.gridStepCm > 0) setGridStepCm(data.gridStepCm);
        if (typeof data.gridVisible === 'boolean') setGridVisible(data.gridVisible);
        if (typeof data.rulersVisible === 'boolean') setRulersVisible(data.rulersVisible);
        if (typeof data.snapGrid === 'boolean') setSnapGrid(data.snapGrid);
        if (typeof data.snapObjects === 'boolean') setSnapObjects(data.snapObjects);
        if (typeof data.snapConnections === 'boolean') setSnapConnections(data.snapConnections);
        if (Array.isArray(data.layers)) setLayers(data.layers);
        setSelectedIds([]); setStatus('Proyecto abierto');
      } catch (error) {
        window.alert(error instanceof Error ? `No se pudo abrir: ${error.message}` : 'No se pudo abrir este archivo.');
      }
      event.target.value = '';
    };
    reader.readAsText(file);
  };

  const buildExportMarkup = () => {
    const svg = svgRef.current;
    if (!svg) return null;
    const clone = svg.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', String(PAGE.width));
    clone.setAttribute('height', String(PAGE.height));
    clone.setAttribute('viewBox', `${pan.x} ${pan.y} ${PAGE.width * zoom} ${PAGE.height * zoom}`);
    clone.querySelectorAll('.canvas-background,.selection-outline,.resize-handle,.rotate-handle,.handle-line,.control-handle,.curve-node,.draft-connector,.connector-hit').forEach((element) => element.remove());
    const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.textContent = '.page-surface{fill:#fff;stroke:#e6e9ef;stroke-width:1}.shape-label{font-family:Arial,sans-serif;fill:#3e4859;text-anchor:middle;dominant-baseline:central}.connector-caption{font:11px Arial,sans-serif;fill:#8a93a1;text-anchor:middle}.measure-label,.measure-total{font:11px Arial,sans-serif;fill:#515fbc;text-anchor:middle;paint-order:stroke;stroke:#fff;stroke-width:4;stroke-linejoin:round}.measure-total{font-weight:bold;font-size:10px}';
    clone.insertBefore(style, clone.firstChild);
    return new XMLSerializer().serializeToString(clone);
  };
  const exportSvg = () => {
    const markup = buildExportMarkup();
    if (!markup) return;
    downloadBlob('diagrama.svg', new Blob([markup], { type: 'image/svg+xml;charset=utf-8' }));
    setShowExportMenu(false);
  };
  const exportPng = () => {
    const markup = buildExportMarkup();
    if (!markup) return;
    const url = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml;charset=utf-8' }));
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas'); canvas.width = PAGE.width; canvas.height = PAGE.height;
      const context = canvas.getContext('2d');
      if (!context) { URL.revokeObjectURL(url); window.alert('Este navegador no permite exportar a PNG.'); return; }
      context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(image, 0, 0, PAGE.width, PAGE.height);
      canvas.toBlob((blob) => { if (blob) downloadBlob('diagrama.png', blob); else window.alert('No se pudo crear el PNG.'); URL.revokeObjectURL(url); }, 'image/png');
    };
    image.onerror = () => { URL.revokeObjectURL(url); window.alert('No se pudo preparar la imagen SVG para exportar.'); };
    image.src = url;
    setShowExportMenu(false);
  };
  const exportPdf = () => {
    const markup = buildExportMarkup();
    if (!markup) return;
    const popup = window.open('', '_blank');
    if (!popup) { window.alert('Permite las ventanas emergentes para imprimir como PDF.'); return; }
    popup.document.write(`<html lang="es"><head><title>Diagrama</title><style>@page{size:landscape;margin:12mm}body{margin:0}svg{width:100%;height:auto;max-height:95vh}</style></head><body>${markup}<script>window.onload=()=>window.print()<\\/script></body></html>`);
    popup.document.close(); setShowExportMenu(false);
  };

  const saveStencil = () => {
    if (selected.length !== 1 || selected[0].kind === 'connector') { window.alert('Selecciona una forma para guardarla como stencil.'); return; }
    const name = window.prompt('Nombre de la nueva forma:');
    if (!name?.trim()) return;
    const shape = selected[0];
    const next = [...stencils, { name: name.trim(), kind: shape.kind, fill: shape.fill, stroke: shape.stroke }];
    setStencils(next); localStorage.setItem('trama-stencils', JSON.stringify(next)); setActiveTab('Personalizadas');
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const kind = event.dataTransfer.getData('application/trama-shape') as ShapeKind;
    const stencilName = event.dataTransfer.getData('application/trama-stencil-name');
    const stencil = stencilName ? {
      name: stencilName,
      kind: event.dataTransfer.getData('application/trama-stencil-kind') as ShapeKind,
      fill: event.dataTransfer.getData('application/trama-stencil-fill'),
      stroke: event.dataTransfer.getData('application/trama-stencil-stroke'),
    } : undefined;
    if ((!kind && !stencil) || !svgRef.current) return;
    const bounds = svgRef.current.getBoundingClientRect();
    createShape(stencil?.kind ?? kind, { x: (event.clientX - bounds.left - pan.x) / zoom, y: (event.clientY - bounds.top - pan.y) / zoom }, stencil);
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (event.code === 'Space') { spaceRef.current = true; event.preventDefault(); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); saveProject(); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'o') { event.preventDefault(); fileRef.current?.click(); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); undo(); }
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (mod && key === 'y') { event.preventDefault(); redo(); }
      if (mod && key === 'x') { event.preventDefault(); cutSelected(); }
      if (mod && key === 'c') { event.preventDefault(); copySelected(); }
      if (mod && key === 'v') { event.preventDefault(); pasteClipboard(false); }
      if (mod && key === 'd') { event.preventDefault(); selected.length ? duplicateSelected() : pasteClipboard(false); }
      if (mod && key === 'a') { event.preventDefault(); setSelectedIds(shapes.map((shape) => shape.id)); }
      if (mod && key === 'b') { event.preventDefault(); updateSelection({ bold: !activeShape?.bold }); }
      if (mod && key === 'i') { event.preventDefault(); updateSelection({ italic: !activeShape?.italic }); }
      if (mod && key === 'u') { event.preventDefault(); if (event.shiftKey) ungroupSelected(); else updateSelection({ underline: !activeShape?.underline }); }
      if (mod && key === 'g') { event.preventDefault(); groupSelected(); }
      if (mod && ['1','2','3','4','6','7','8','9'].includes(key)) {
        event.preventDefault();
        const shortcutTool: Partial<Record<string, Tool>> = { '1':'select', '2':'text', '3':'connector', '4':'bezier', '6':'line', '7':'connector', '8':'rect', '9':'ellipse' };
        const nextTool = shortcutTool[key]; if (nextTool) { setTool(nextTool); setDraftNodes([]); }
      }
      if (event.key === 'Delete' || event.key === 'Backspace') deleteSelected();
      if (event.key === 'Escape') { setDraftNodes([]); setTool('select'); setPaintFormat(null); setPaintFormatMultiple(false); setGeometryMenuOpen(false); }
      if (event.key === 'Enter' && tool === 'bezier' && draftNodes.length > 1) addConnector(draftNodes, 'bezier');
      if (key === 'v' && !mod) setTool('select');
    };
    const onKeyUp = (event: KeyboardEvent) => { if (event.code === 'Space') spaceRef.current = false; };
    window.addEventListener('keydown', onKeyDown); window.addEventListener('keyup', onKeyUp);
    return () => { window.removeEventListener('keydown', onKeyDown); window.removeEventListener('keyup', onKeyUp); };
  }, [activeShape, addConnector, copySelected, cutSelected, deleteSelected, draftNodes, duplicateSelected, groupSelected, pasteClipboard, redo, saveProject, selected, shapes, tool, undo, ungroupSelected, updateSelection]);

  useEffect(() => {
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      setZoom((value) => Math.min(1.8, Math.max(0.35, value * (event.deltaY < 0 ? 1.08 : 0.92))));
    };
    const svg = svgRef.current;
    svg?.addEventListener('wheel', onWheel, { passive: false });
    return () => svg?.removeEventListener('wheel', onWheel);
  }, []);

  const shownGroups = BASE_STENCILS.map((group) => ({ ...group, items: group.items.filter((item) => item.label.toLowerCase().includes(search.toLowerCase())) })).filter((group) => group.items.length > 0);
  const displayPoint = (value: number) => displayNumber(value / pixelsPerUnit);
  return <div className="app-shell" onDragOver={(event) => event.preventDefault()} onDrop={handleDrop}>
    <style>{`.ribbon-shell{background:#fff;border-bottom:1px solid #e7eaf0;z-index:3}.ribbon-tabs{height:34px;display:flex;align-items:stretch;padding:0 18px;gap:4px;border-bottom:1px solid #edf0f4}.ribbon-tabs button{border:0;background:transparent;color:#687386;padding:0 13px;font-size:12px;font-weight:600;border-radius:6px 6px 0 0;cursor:pointer}.ribbon-tabs button.active{color:#5969c7;border-bottom:2px solid #5969c7}.ribbon-panel{min-height:64px;display:flex;align-items:center;padding:5px 16px;gap:10px;overflow-x:auto}.ribbon-panel>.ribbon-group{height:48px;display:flex;align-items:center;gap:4px;padding-right:10px;border-right:1px solid #e8ebf0;flex:none}.ribbon-panel .tool-button,.ribbon-panel .ribbon-action{display:flex;align-items:center;justify-content:center;gap:5px;border:0;border-radius:6px;background:transparent;color:#596579;padding:6px 8px;white-space:nowrap;font-size:11px;cursor:pointer}.ribbon-panel .tool-button{flex-direction:column;min-width:68px;height:48px}.ribbon-panel .ribbon-action:hover,.ribbon-panel .tool-button:hover{background:#f3f5fa}.ribbon-panel .tool-button.active,.ribbon-panel .ribbon-action.active{background:#eff0ff;color:#5969c7}.ribbon-panel button:disabled{opacity:.42;cursor:default}.ribbon-panel .export-wrap{position:relative}.ribbon-panel .export-menu{top:48px;left:0;z-index:10}.ribbon-hint{margin-left:auto;color:#8b94a2;font-size:10px;white-space:nowrap}.ribbon-select{display:flex;flex-direction:column;gap:3px;color:#7a8494;font-size:10px}.ribbon-select select,.ribbon-select input{width:100px;border:1px solid #dfe3eb;border-radius:5px;padding:4px;color:#374151;background:white}.ribbon-color-group label{display:flex;align-items:center;gap:5px;font-size:10px;color:#6b7482}.ribbon-data-total{font-weight:600;color:#5969c7;font-size:13px;white-space:nowrap}.ribbon-data-summary{display:flex;align-items:center;gap:12px;min-width:0}.ribbon-data-table{display:flex;gap:6px;max-width:560px;overflow-x:auto}.ribbon-data-table span{border:1px solid #e8ebf0;background:#fafbfc;border-radius:5px;padding:5px 7px;color:#667085;font-size:10px;white-space:nowrap}.segment-hit-area{fill:none;stroke:transparent;stroke-width:18;pointer-events:stroke;cursor:move}.segment-bend-handle{fill:white;stroke:#5969c7;stroke-width:2;cursor:move;vector-effect:non-scaling-stroke}.segment-actions{display:grid;gap:6px;padding:9px;margin:10px 15px;border:1px solid #e5e8ef;border-radius:8px;font-size:11px}.segment-actions button{border:1px solid #e0e4eb;background:#fff;border-radius:5px;padding:6px;text-align:left;color:#586376;cursor:pointer}@media(max-width:900px){.ribbon-hint{display:none}.ribbon-panel{padding:4px 8px}.ribbon-tabs{padding:0 8px}}`}</style><style>{`.inicio-ribbon{height:122px;min-height:122px;align-items:stretch;gap:0;padding:4px 10px 0;overflow-x:auto;overflow-y:visible}.inicio-ribbon>.ribbon-group{height:100%;min-height:0;display:flex;flex-direction:column;justify-content:space-between;align-items:stretch;gap:0;padding:0 8px 4px;border-right:1px solid #dfe3e9;flex:none;position:relative}.inicio-ribbon>.ribbon-group:last-of-type{border-right:0}.ribbon-group-content{height:95px;display:flex;gap:6px;align-items:center;justify-content:center}.ribbon-caption{height:16px;text-align:center;color:#707b8b;font-size:10px;white-space:nowrap;letter-spacing:.01em}.inicio-ribbon button,.inicio-ribbon select,.inicio-ribbon input{font-family:inherit}.inicio-ribbon button{color:#3f4a5a;background:transparent;border:0;border-radius:4px;cursor:pointer;font-size:11px;white-space:nowrap}.inicio-ribbon button:hover,.inicio-ribbon summary:hover{background:#edf1f8}.inicio-ribbon button.active{background:#e8ebfb;color:#4f60bd}.inicio-ribbon button:disabled{opacity:.42;cursor:default}.clipboard-content{gap:8px}.paste-dropdown{height:82px;width:62px}.paste-dropdown summary{list-style:none;height:82px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;cursor:pointer;font-size:11px;border-radius:5px}.paste-dropdown summary::-webkit-details-marker{display:none}.large-ribbon-icon{font-size:30px;color:#586abd}.ribbon-stack,.tool-column,.organize-stack,.edit-column{display:flex;flex-direction:column;gap:2px}.ribbon-stack button{height:25px;display:flex;align-items:center;gap:6px;text-align:left}.font-content,.paragraph-content{flex-direction:column;gap:4px}.font-top-row,.font-bottom-row,.paragraph-row{display:flex;align-items:center;gap:3px}.font-top-row select{width:134px}.font-top-row input{width:48px}.font-top-row select,.font-top-row input,.font-top-row button,.font-bottom-row select,.paragraph-row button{height:29px;border:1px solid #dce1e9;border-radius:4px;background:#fff;padding:3px 6px;font-size:11px}.font-bottom-row button{height:29px;min-width:28px}.font-bottom-row select{width:68px}.text-color-control{position:relative;display:grid;place-items:center;width:30px;height:28px;border-bottom:3px solid #3e4859;font-weight:700;cursor:pointer}.text-color-control input{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer}.paragraph-row button{min-width:25px}.tools-content{gap:5px}.tool-column{align-items:stretch}.tool-column>button{display:flex;align-items:center;gap:5px;min-height:27px;padding:3px 6px;text-align:left}.tool-column>button span:last-child{font-size:10px}.tool-letter{font-size:19px;font-weight:600;line-height:20px}.geometry-column{position:relative}.geometry-column>button{min-width:58px}.geometry-column>button:first-child{min-height:38px;justify-content:center;border:1px solid #dce1e9;background:#fff}.geometry-menu,.ribbon-menu{position:absolute;top:100%;left:0;z-index:20;min-width:190px;padding:5px;background:#fff;border:1px solid #dce1e9;border-radius:6px;box-shadow:0 8px 24px #17203324}.geometry-menu button,.ribbon-menu button{height:29px;display:flex;align-items:center;justify-content:flex-start;gap:8px;width:100%;padding:5px 8px;text-align:left}.geometry-menu kbd,.ribbon-menu kbd{margin-left:auto;color:#8b94a2;font-size:10px}.style-content{gap:8px}.quick-style{width:76px;height:76px;border:1px solid #dce1e9!important;background:#fff!important;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px}.quick-style span{font-size:27px;color:#6575c5}.quick-style b{font-size:10px;font-weight:500}.style-stack{height:84px;display:flex;flex-direction:column;justify-content:space-around;min-width:112px}.style-stack>.ribbon-dropdown{position:relative}.style-stack summary,.organize-content summary,.editing-content summary{list-style:none;cursor:pointer;border-radius:4px;padding:5px 7px;font-size:11px}.ribbon-dropdown summary::-webkit-details-marker{display:none}.style-stack .ribbon-menu{top:0;left:100%;min-width:190px}.color-palette{display:grid;grid-template-columns:repeat(4,26px);gap:5px}.color-palette button{height:24px;width:24px;border:1px solid #d8dde5}.color-palette .no-fill,.color-palette label{grid-column:span 4;width:auto}.color-palette label{display:flex;align-items:center;gap:8px;padding:4px;font-size:11px}.color-palette label input{width:100px}.style-menu{display:flex;flex-direction:column;gap:5px}.style-menu label{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px}.organize-content{gap:6px;align-items:center}.organize-stack{align-items:stretch}.organize-stack>button{height:23px;text-align:left}.organize-content .ribbon-menu{top:0;left:100%}.editing-content{min-width:200px;gap:4px;align-items:flex-start;position:relative;flex-direction:column}.editing-content>.ribbon-dropdown{position:relative}.editing-content>.ribbon-dropdown .ribbon-menu{top:0;left:100%}.edit-column{gap:2px}.find-mini{display:flex;align-items:center}.find-mini input{width:142px;height:25px;border:1px solid #dce1e9;border-radius:4px;padding:4px;font-size:10px}.find-mini button{height:24px}.layer-menu{min-width:245px!important}.ribbon-layer-row{display:grid;grid-template-columns:1fr 30px 70px 45px;align-items:center;gap:3px}.ribbon-layer-row button{font-size:10px}.inicio-ribbon .ribbon-hint{position:absolute;right:8px;bottom:0;background:#fff;padding:0 3px;font-size:9px}@media(max-width:1100px){.inicio-ribbon{height:116px;min-height:116px}.inicio-ribbon>.ribbon-group{padding-left:5px;padding-right:5px}.font-top-row select{width:105px}}`}</style>
    <header className="topbar">
      <div className="brand-mark"><span className="brand-glyph"><i /><i /><i /></span><span className="brand-name">trama</span><span className="brand-divider" /></div>
      <div className="document-title"><input aria-label="Nombre del documento" value={documentTitle} onChange={(event) => { setDocumentTitle(event.target.value); setStatus('Cambios sin guardar'); }} /><span className="saved-dot" title={status} /></div>
      <nav className="top-menu" aria-label="Menú principal">
        <button onClick={saveProject}>Archivo</button><button onClick={() => setActiveTab('Formas')}>Editar</button><button onClick={() => setActiveTab('Capas')}>Ver</button>
      </nav>
      <div className="top-actions">
        <button className="icon-button" title="Deshacer (Ctrl+Z)" onClick={undo} disabled={!undoStack.length}><Icon name="undo" /></button>
        <button className="icon-button" title="Rehacer (Ctrl+Y)" onClick={redo} disabled={!redoStack.length}><Icon name="redo" /></button>
        <span className="action-divider" />
        <button className="quiet-button" onClick={() => fileRef.current?.click()}><Icon name="file" /> Abrir</button>
        <button className="quiet-button" onClick={saveProject}><Icon name="save" /> Guardar</button>
        <div className="export-wrap"><button className="primary-button" onClick={() => setShowExportMenu((value) => !value)}><Icon name="download" /> Exportar <span className="caret">⌄</span></button>
          {showExportMenu && <div className="export-menu"><button onClick={exportSvg}>SVG vectorial</button><button onClick={exportPng}>Imagen PNG</button><button onClick={exportPdf}>PDF para imprimir</button><button onClick={saveProject}>Proyecto JSON</button></div>}
        </div>
      </div>
    </header>

    <div className="ribbon-shell">
      <nav className="ribbon-tabs" aria-label="Cinta de opciones">
        {['Archivo', 'Inicio', 'Insertar', 'Dibujar', 'Diseño', 'Datos', 'Vista'].map((tab) => <button key={tab} className={ribbonTab === tab ? 'active' : ''} onClick={() => setRibbonTab(tab)}>{tab}</button>)}
      </nav>
      <div className={`ribbon-panel ${ribbonTab === 'Inicio' ? 'inicio-ribbon' : ''}`}>
        {ribbonTab === 'Archivo' && <>
          <div className="ribbon-group"><button className="ribbon-action" onClick={newDocument}><Icon name="file" /><span>Nuevo</span></button><button className="ribbon-action" onClick={() => fileRef.current?.click()}><Icon name="file" /><span>Abrir</span></button><button className="ribbon-action" onClick={saveProject}><Icon name="save" /><span>Guardar</span></button><button className="ribbon-action" onClick={saveProject}><Icon name="copy" /><span>Guardar como</span></button></div>
          <div className="ribbon-group"><div className="export-wrap"><button className="ribbon-action" onClick={() => setShowExportMenu((value) => !value)}><Icon name="download" /><span>Exportar ▾</span></button>{showExportMenu && <div className="export-menu"><button onClick={exportSvg}>SVG vectorial</button><button onClick={exportPng}>Imagen PNG</button><button onClick={exportPdf}>PDF para imprimir</button><button onClick={saveProject}>Proyecto JSON</button></div>}</div><button className="ribbon-action" onClick={() => setSelectedIds([])}><Icon name="settings" /><span>Configurar página</span></button></div>
        </>}
        {ribbonTab === 'Inicio' && <>
          <div className="ribbon-group"><div className="ribbon-group-content clipboard-content"><details className="ribbon-dropdown paste-dropdown"><summary title="Pegar (Ctrl+V)"><span className="large-ribbon-icon">▣</span><b>Pegar</b><span>▾</span></summary><div className="ribbon-menu"><button onClick={() => pasteClipboard(false)} disabled={!clipboard.length}>Pegar <kbd>Ctrl+V</kbd></button><button onClick={pasteAtSamePosition} disabled={!clipboard.length}>Pegar en el mismo sitio</button><button onClick={duplicateSelected} disabled={!selected.length}>Duplicar <kbd>Ctrl+D</kbd></button></div></details><div className="ribbon-stack"><button title="Cortar (Ctrl+X)" onClick={cutSelected} disabled={!selected.length}>✂ <span>Cortar</span></button><button title="Copiar (Ctrl+C)" onClick={copySelected} disabled={!selected.length}>▢ <span>Copiar</span></button><button className={paintFormat ? 'active' : ''} title="Copiar formato: doble clic mantiene el modo activo" onClick={(event) => togglePaintFormat(event.detail > 1)} disabled={!activeShape}>🖌 <span>Copiar formato</span></button></div></div><div className="ribbon-caption">Portapapeles</div></div>
          <div className="ribbon-group"><div className="ribbon-group-content font-content"><div className="font-top-row"><select aria-label="Familia tipográfica" title="Familia tipográfica" value={activeShape?.fontFamily ?? 'Arial'} onChange={(event) => updateSelection({ fontFamily: event.target.value })}><option>Arial</option><option>Calibri</option><option>Segoe UI</option><option>Inter</option><option>Times New Roman</option><option>Georgia</option><option>Courier New</option></select><input aria-label="Tamaño de fuente" title="Tamaño en puntos" type="number" min="8" max="72" value={activeShape?.fontSize ?? 12} onChange={(event) => updateSelection({ fontSize: Math.min(72, Math.max(8, Number(event.target.value) || 12)) })} /><button title="Aumentar tamaño" onClick={() => updateSelection({ fontSize: Math.min(72, (activeShape?.fontSize ?? 12) + 1) })}>A▲</button><button title="Disminuir tamaño" onClick={() => updateSelection({ fontSize: Math.max(8, (activeShape?.fontSize ?? 12) - 1) })}>A▼</button></div><div className="font-bottom-row"><button className={activeShape?.bold ? 'active' : ''} title="Negrita (Ctrl+B)" onClick={() => updateSelection({ bold: !activeShape?.bold })}><b>N</b></button><button className={activeShape?.italic ? 'active' : ''} title="Cursiva (Ctrl+I)" onClick={() => updateSelection({ italic: !activeShape?.italic })}><i>K</i></button><button className={activeShape?.underline ? 'active' : ''} title="Subrayado (Ctrl+U)" onClick={() => updateSelection({ underline: !activeShape?.underline })}><u>S</u></button><button className={activeShape?.strike ? 'active' : ''} title="Tachado" onClick={() => updateSelection({ strike: !activeShape?.strike })}><s>abc</s></button><select title="Cambiar mayúsculas/minúsculas" defaultValue="" onChange={(event) => { if (!activeShape) return; const mode = event.target.value; const text = mode === 'upper' ? activeShape.text.toLocaleUpperCase() : mode === 'lower' ? activeShape.text.toLocaleLowerCase() : activeShape.text.replace(/(^|[.!?]\s+)(\p{L})/gu, (_match, prefix, letter) => prefix + letter.toLocaleUpperCase()); updateSelection({ text }); event.target.value = ''; }}><option value="">Aa ▾</option><option value="sentence">Tipo oración</option><option value="lower">minúsculas</option><option value="upper">MAYÚSCULAS</option></select><label className="text-color-control" title="Color de texto">A<input type="color" value={activeShape?.textColor ?? '#3e4859'} onChange={(event) => updateSelection({ textColor: event.target.value })} /></label></div></div><div className="ribbon-caption">Fuente</div></div>
          <div className="ribbon-group"><div className="ribbon-group-content paragraph-content"><div className="paragraph-row"><button title="Alinear arriba" onClick={() => updateSelection({ verticalAlign: 'top' })}>↑ A</button><button title="Alinear al medio" onClick={() => updateSelection({ verticalAlign: 'middle' })}>↕ A</button><button title="Alinear abajo" onClick={() => updateSelection({ verticalAlign: 'bottom' })}>↓ A</button><button title="Viñetas" onClick={() => { if (!activeShape) return; const text = activeShape.text.startsWith('• ') ? activeShape.text.slice(2) : `• ${activeShape.text}`; updateSelection({ text }); }}>•≡</button><button title="Girar bloque de texto" onClick={() => updateSelection({ textRotation: activeShape?.textRotation === 90 ? 270 : activeShape?.textRotation === 270 ? 0 : 90 })}>A↻</button></div><div className="paragraph-row"><button title="Izquierda" onClick={() => updateSelection({ textAlign: 'left' })}>☰</button><button title="Centrar" onClick={() => updateSelection({ textAlign: 'center' })}>≡</button><button title="Derecha" onClick={() => updateSelection({ textAlign: 'right' })}>☷</button><button title="Justificar" onClick={() => updateSelection({ textAlign: 'justify' })}>▤</button><button title="Disminuir sangría" onClick={() => activeShape && updateSelection({ text: activeShape.text.replace(/^  /gm, '') })}>⇤</button><button title="Aumentar sangría" onClick={() => activeShape && updateSelection({ text: activeShape.text.replace(/^/gm, '  ') })}>⇥</button></div></div><div className="ribbon-caption">Párrafo</div></div>
          <div className="ribbon-group"><div className="ribbon-group-content tools-content"><div className="tool-column"><button className={tool === 'select' ? 'active' : ''} title="Herramienta Puntero (Ctrl+1)" onClick={() => setTool('select')}><Icon name="select" size={19} /><span>Puntero</span></button><button className={tool === 'connector' ? 'active' : ''} title="Conector (Ctrl+3)" onClick={() => { setTool('connector'); setDraftNodes([]); }}><Icon name="connector" size={19} /><span>Conector</span></button><button className={tool === 'text' ? 'active' : ''} title="Texto (Ctrl+2)" onClick={() => setTool('text')}><span className="tool-letter">T</span><span>Texto</span></button></div><div className="tool-column geometry-column"><button className={['rect','ellipse','line'].includes(tool) ? 'active' : ''} onClick={() => setGeometryMenuOpen((value) => !value)} title="Herramientas de dibujo geométrico"><span className="tool-letter">{tool === 'ellipse' ? '◯' : tool === 'line' ? '／' : '▭'}</span><span>▾</span></button>{geometryMenuOpen && <div className="geometry-menu">{[['rect','Rectángulo','Ctrl+8'],['ellipse','Elipse','Ctrl+9'],['line','Líneas','Ctrl+6'],['bezier','Forma libre / curva Bézier','Enter'],['bezier','Lápiz','Ctrl+4'],['connector','Arco','Ctrl+7']].map(([value,label,shortcut]) => <button key={label} onClick={() => { setTool(value as Tool); setDraftNodes([]); setGeometryMenuOpen(false); }}><span>{value === 'ellipse' ? '◯' : value === 'line' ? '／' : value === 'bezier' ? '⌁' : '▭'}</span>{label}<kbd>{shortcut}</kbd></button>)}</div>}<button className={tool === 'bezier' ? 'active' : ''} title="Curva Bézier medida: clic para nodos, Enter para finalizar" onClick={() => { setTool('bezier'); setDraftNodes([]); }}><Icon name="bezier" size={19} /><span>Bézier</span></button><button title="Punto de conexión (Ctrl+Mayús+1)" onClick={() => window.alert('Selecciona el conector y usa los puntos existentes; la edición de puntos personalizados aún no está disponible.')}>× <span>Conexión</span></button><button title="Bloque de texto (Ctrl+Mayús+4)" onClick={() => setTool('text')}>▱ <span>Bloque texto</span></button></div></div><div className="ribbon-caption">Herramientas</div></div>
          <div className="ribbon-group"><div className="ribbon-group-content style-content"><button className="quick-style" title="Aplicar estilo rápido" onClick={() => updateSelection({ fill: '#e8edff', stroke: '#6575c5', strokeWidth: 2, opacity: 1 })}><span>▧</span><b>Estilos<br/>rápidos</b></button><div className="style-stack"><details className="ribbon-dropdown"><summary>Relleno ▾</summary><div className="ribbon-menu color-palette">{['#e8edff','#e5f4ef','#fff1d8','#fbe8e6','#ffffff','#edf0f5','#d7ecf4','#f0e2f5'].map((color) => <button key={color} style={{ background: color }} title={color} onClick={() => updateSelection({ fill: color })} />)}<button className="no-fill" onClick={() => updateSelection({ fill: 'none' })}>Sin relleno</button><label>Opacidad <input type="range" min="0.1" max="1" step="0.05" value={activeShape?.opacity ?? 1} onChange={(event) => updateSelection({ opacity: Number(event.target.value) })} /></label></div></details><details className="ribbon-dropdown"><summary>Línea ▾</summary><div className="ribbon-menu style-menu"><label>Color <input type="color" value={activeShape?.stroke === 'none' ? '#ffffff' : activeShape?.stroke ?? '#7788ca'} onChange={(event) => updateSelection({ stroke: event.target.value })} /></label><label>Grosor <select value={activeShape ? Math.round(activeShape.strokeWidth * .75 * 2) / 2 : 1.5} onChange={(event) => updateSelection({ strokeWidth: Number(event.target.value) * 4 / 3 })}>{[0.5,1,1.5,2,3,4,5,6].map((n) => <option key={n}>{n}</option>)}</select> pt</label><label>Guiones <select value={activeShape?.strokeDash ?? 'solid'} onChange={(event) => updateSelection({ strokeDash: event.target.value as DiagramShape['strokeDash'] })}><option value="solid">Continua</option><option value="dash">Trazos</option><option value="dot">Puntos</option><option value="dashdot">Trazo-punto</option></select></label><button onClick={() => updateSelection({ stroke: 'none' })}>Sin línea</button><label>Esquinas <input type="range" min="0" max="40" value={activeShape?.cornerRadius ?? 12} onChange={(event) => updateSelection({ cornerRadius: Number(event.target.value) })} /></label></div></details><details className="ribbon-dropdown"><summary>Efectos ▾</summary><div className="ribbon-menu style-menu"><button onClick={() => window.alert('El efecto de sombra aún no está disponible.')}>Sombra: ninguna / suave / desplazada</button><button onClick={() => window.alert('El resplandor aún no está disponible.')}>Resplandor</button></div></details></div></div><div className="ribbon-caption">Estilos de forma</div></div>
          <div className="ribbon-group"><div className="ribbon-group-content organize-content"><div className="organize-stack"><details className="ribbon-dropdown"><summary>Alinear ▾</summary><div className="ribbon-menu"><button onClick={() => alignSelected('left')}>Izquierda</button><button onClick={() => alignSelected('center')}>Centro vertical</button><button onClick={() => alignSelected('top')}>Superior</button></div></details><details className="ribbon-dropdown"><summary>Posición ▾</summary><div className="ribbon-menu"><button onClick={distributeSelected}>Distribuir horizontalmente</button><button onClick={() => reorder(true)}>Invertir orden / al frente</button></div></details></div><div className="organize-stack"><button onClick={() => reorder(true)}>Traer al frente</button><button onClick={() => reorder(false)}>Enviar al fondo</button><button onClick={groupSelected} disabled={selected.length < 2}>Agrupar <kbd>Ctrl+G</kbd></button><button onClick={ungroupSelected}>Desagrupar <kbd>Ctrl+Mayús+U</kbd></button><button onClick={() => updateSelection({ rotation: ((activeShape?.rotation ?? 0) + 90) % 360 })}>Girar 90°</button></div></div><div className="ribbon-caption">Organizar</div></div>
          <div className="ribbon-group"><div className="ribbon-group-content editing-content"><details className="ribbon-dropdown"><summary>Cambiar forma ▾</summary><div className="ribbon-menu">{(['rect','rounded','ellipse','diamond','triangle','terminator'] as ShapeKind[]).map((kind) => <button key={kind} onClick={() => replaceSelectedKind(kind)}>{kind}</button>)}</div></details><div className="edit-column"><div className="find-mini"><input aria-label="Buscar en el dibujo" placeholder="Buscar texto/número…" value={findText} onChange={(event) => setFindText(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') findAndSelect(findText); }} /><button title="Buscar" onClick={() => findAndSelect(findText)}><Icon name="search" size={14} /></button></div><details className="ribbon-dropdown"><summary>Capas ▾</summary><div className="ribbon-menu layer-menu"><button onClick={() => { const name = window.prompt('Nombre de la nueva capa:', `Capa ${layers.length + 1}`); if (name?.trim()) setLayers((value) => [...value, { id: nextId(), name: name.trim(), visible: true, locked: false, opacity: 1 }]); }}>+ Nueva capa</button>{layers.map((layer) => <div className="ribbon-layer-row" key={layer.id}><button onClick={() => setLayers((items) => items.map((item) => item.id === layer.id ? { ...item, visible: !item.visible } : item))}>{layer.visible ? '◉' : '○'} {layer.name}</button><button title="Bloquear/desbloquear" onClick={() => setLayers((items) => items.map((item) => item.id === layer.id ? { ...item, locked: !item.locked } : item))}>{layer.locked ? '🔒' : '◇'}</button><input title="Opacidad de capa" type="range" min="0.1" max="1" step="0.1" value={layer.opacity ?? 1} onChange={(event) => setLayers((items) => items.map((item) => item.id === layer.id ? { ...item, opacity: Number(event.target.value) } : item))} /><button title="Asignar selección a esta capa" onClick={() => selected.length && commit(shapes.map((shape) => selectedIds.includes(shape.id) ? { ...shape, layerId: layer.id } : shape))}>Asignar</button></div>)}</div></details><details className="ribbon-dropdown"><summary>Seleccionar ▾</summary><div className="ribbon-menu"><button onClick={() => setSelectedIds(shapes.map((shape) => shape.id))}>Seleccionar todo <kbd>Ctrl+A</kbd></button><button onClick={() => setSelectedIds(shapes.filter((shape) => activeShape && shape.kind === activeShape.kind).map((shape) => shape.id))}>Seleccionar mismo tipo</button><button onClick={() => setSelectedIds(shapes.filter((shape) => shape.layerId === activeLayer).map((shape) => shape.id))}>Seleccionar por capa</button><button onClick={() => window.alert('Selección por lazo: mantén Mayús y arrastra el puntero sobre el lienzo.')}>Seleccionar por lazo</button></div></details></div></div><div className="ribbon-caption">Edición</div></div>
        </>}
        {ribbonTab === 'Insertar' && <>
          <div className="ribbon-group"><button className="ribbon-action" onClick={() => createShape('rect')}><span>▭</span><span>Rectángulo</span></button><button className="ribbon-action" onClick={() => createShape('ellipse')}><span>◯</span><span>Elipse</span></button><button className="ribbon-action" onClick={() => addConnector([{ x: 120, y: 120 }, { x: 280, y: 120 }], 'straight')}><Icon name="connector" /><span>Línea</span></button><button className="ribbon-action" onClick={() => addConnector([{ x: 120, y: 160 }, { x: 280, y: 160 }], 'straight')}><Icon name="arrow" /><span>Flecha</span></button></div>
          <div className="ribbon-group"><button className="ribbon-action" onClick={() => createShape('rounded')}><span>▢</span><span>Contenedor</span></button><button className="ribbon-action" onClick={() => createShape('rect')}><span>T</span><span>Cuadro de texto</span></button><button className="ribbon-action" onClick={() => createShape('ellipse', undefined, { name: `Obstáculo ${shapes.filter((shape) => shape.kind !== 'connector').length}`, kind: 'ellipse', fill: '#fff1d8', stroke: '#d49b48' })}><span>①</span><span>Numerar obstáculo</span></button></div>
        </>}
        {ribbonTab === 'Dibujar' && <>
          <div className="ribbon-group"><button className={`tool-button ${tool === 'bezier' ? 'active' : ''}`} onClick={() => { setTool('bezier'); setDraftNodes([]); }}><Icon name="bezier" /><span>Bézier por tramos</span></button><button className={`tool-button ${tool === 'connector' ? 'active' : ''}`} onClick={() => { setTool('connector'); setDraftNodes([]); }}><Icon name="connector" /><span>Polilínea</span></button><button className="ribbon-action" onClick={() => setShowMeasurements((value) => !value)}><Icon name="ruler" /><span>Regla temporal</span></button></div>
          <div className="ribbon-group"><label className="ribbon-select">Estilo<select value={draftStyle} onChange={(event) => setDraftStyle(event.target.value as typeof draftStyle)}><option value="orthogonal">Ortogonal</option><option value="straight">Recto</option><option value="curved">Curvo</option></select></label><button className="ribbon-action" onClick={() => setShowMeasurements((value) => !value)}><span>⌫</span><span>Borrador / medidas</span></button></div>
        </>}
        {ribbonTab === 'Diseño' && <>
          <div className="ribbon-group"><label className="ribbon-select">Unidades<select value={unit} onChange={(event) => setUnitAndScale(event.target.value as Unit)}>{UNIT_OPTIONS.map((item) => <option key={item}>{item}</option>)}</select></label><label className="ribbon-select">Escala px/{unit}<input aria-label="Escala rápida" type="number" min="0.01" step="0.1" value={displayNumber(pixelsPerUnit)} onChange={(event) => setPixelsPerCm(Math.max(0.01, Number(event.target.value) || 0.01) / toCentimeters(1, unit))} /></label></div>
          <div className="ribbon-group"><button className="ribbon-action" onClick={() => setDraftStyle('orthogonal')}><span>└</span><span>Ortogonal</span></button><button className="ribbon-action" onClick={() => setDraftStyle('straight')}><span>／</span><span>Recto</span></button><button className="ribbon-action" onClick={() => setDraftStyle('curved')}><Icon name="bezier" /><span>Curvo</span></button></div>
        </>}
        {ribbonTab === 'Datos' && <>
          <div className="ribbon-group"><button className="ribbon-action" onClick={() => { const visible = !showDataLabels; setShowDataLabels(visible); commit(shapes.map((shape) => shape.kind === 'connector' ? { ...shape, showMeasurement: visible } : shape)); }}><Icon name="eye" /><span>{showDataLabels ? 'Ocultar' : 'Mostrar'} etiquetas</span></button><button className="ribbon-action" onClick={exportCsv}><Icon name="download" /><span>Exportar CSV</span></button></div>
          <div className="ribbon-data-summary"><div className="ribbon-data-total">Σ {formatMeasure(shapes.filter((shape) => shape.kind === 'connector' && shape.nodes).reduce((sum, shape) => sum + connectorLengths(shape.nodes!, shape.connectorStyle ?? 'straight', routeObstacles).reduce((a, b) => a + b, 0), 0) / pixelsPerUnit, unit)} total · {shapes.filter((shape) => shape.kind === 'connector').length} rutas</div><div className="ribbon-data-table">{shapes.filter((shape) => shape.kind === 'connector' && shape.nodes).flatMap((shape) => connectorLengths(shape.nodes!, shape.connectorStyle ?? 'straight', routeObstacles).map((length, index) => <span key={`${shape.id}-${index}`}>{shape.name} · Tramo {index + 1}: {formatMeasure(length / pixelsPerUnit, unit)}</span>))}</div></div>
        </>}
        {ribbonTab === 'Vista' && <>
          <div className="ribbon-group"><button className="ribbon-action" onClick={() => setZoom((value) => Math.min(1.8, value + 0.1))}><Icon name="plus" /><span>Acercar</span></button><button className="ribbon-action" onClick={() => setZoom((value) => Math.max(0.35, value - 0.1))}><Icon name="minus" /><span>Alejar</span></button><button className="ribbon-action" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}><span>100%</span><span>Tamaño real</span></button><button className="ribbon-action" onClick={() => { setZoom(0.74); setPan({ x: 110, y: 66 }); }}><span>⌗</span><span>Ajustar página</span></button></div>
          <div className="ribbon-group"><button className={`ribbon-action ${rulersVisible ? 'active' : ''}`} onClick={() => setRulersVisible((value) => !value)}><Icon name="ruler" /><span>Reglas</span></button><button className={`ribbon-action ${gridVisible ? 'active' : ''}`} onClick={() => setGridVisible((value) => !value)}><Icon name="grid" /><span>Cuadrícula</span></button><button className={`ribbon-action ${snapConnections ? 'active' : ''}`} onClick={() => setSnapConnections((value) => !value)}><span>⊙</span><span>Puntos conexión</span></button><button className="ribbon-action" onClick={() => setShowMeasurements((value) => !value)}><span>Σ</span><span>Medidas Bézier</span></button></div>
          <div className="ribbon-group"><button className="ribbon-action" onClick={() => setLeftPanelVisible((value) => !value)}><span>▤</span><span>Formas</span></button><button className="ribbon-action" onClick={() => setInspectorVisible((value) => !value)}><Icon name="settings" /><span>Propiedades</span></button><button className={`ribbon-action ${sizePosVisible ? 'active' : ''}`} onClick={() => setSizePosVisible((value) => !value)}><span>⊞</span><span>Tamaño y posición</span></button></div>
        </>}
        <div className="ribbon-hint">{tool === 'bezier' ? 'Clic para nodos · doble clic en un tramo para insertar otro nodo' : tool === 'connector' ? 'Conecta formas con puntos de conexión' : 'Edición independiente por tramo'}</div>
      </div>
      <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={openProject} />
    </div>

    <main className="workspace" style={{ gridTemplateColumns: `${leftPanelVisible ? '246px' : '0px'} minmax(380px, 1fr) ${inspectorVisible ? '286px' : '0px'}` }}>
      <aside className="left-panel" style={{ display: leftPanelVisible ? undefined : 'none' }}>
        <div className="panel-heading"><div><div className="eyebrow">BIBLIOTECA</div><h2>Formas</h2></div><button className="mini-icon-button" title="Añadir forma personalizada" onClick={saveStencil}><Icon name="plus" /></button></div>
        <div className="shape-search"><Icon name="search" /><input placeholder="Buscar formas" value={search} onChange={(event) => setSearch(event.target.value)} /><kbd>⌘ K</kbd></div>
        <div className="library-tabs"><button className={activeTab === 'Formas' ? 'selected' : ''} onClick={() => setActiveTab('Formas')}>Formas</button><button className={activeTab === 'Personalizadas' ? 'selected' : ''} onClick={() => setActiveTab('Personalizadas')}>Mías{stencils.length > 0 && <span className="tab-count">{stencils.length}</span>}</button><button className={activeTab === 'Capas' ? 'selected' : ''} onClick={() => setActiveTab('Capas')}>Capas</button></div>
        <div className="library-content">
          {activeTab === 'Formas' && shownGroups.map((group) => <section className="shape-group" key={group.group}><div className="group-title">{group.group}<span>⌄</span></div><div className="shape-grid">{group.items.map((item) => <button key={`${group.group}-${item.label}`} className="shape-tile" draggable onDragStart={(event) => event.dataTransfer.setData('application/trama-shape', item.kind)} onClick={() => createShape(item.kind)} title={`${item.label}: arrastra al lienzo`}><span className={`shape-icon shape-${item.kind}`}>{item.icon}</span><span>{item.label}</span></button>)}</div></section>)}
          {activeTab === 'Personalizadas' && <section className="shape-group"><div className="group-title">Mis formas <span>{stencils.length}</span></div>{stencils.length ? <div className="shape-grid">{stencils.map((stencil, index) => <button key={`${stencil.name}-${index}`} className="shape-tile" draggable onDragStart={(event) => { event.dataTransfer.setData('application/trama-shape', stencil.kind); event.dataTransfer.setData('application/trama-stencil-name', stencil.name); event.dataTransfer.setData('application/trama-stencil-kind', stencil.kind); event.dataTransfer.setData('application/trama-stencil-fill', stencil.fill); event.dataTransfer.setData('application/trama-stencil-stroke', stencil.stroke); }} onClick={() => createShape(stencil.kind, undefined, stencil)}><span className="shape-icon" style={{ color: stencil.stroke }}>{stencil.kind === 'ellipse' ? '◯' : stencil.kind === 'diamond' ? '◇' : '▭'}</span><span>{stencil.name}</span></button>)}</div> : <div className="empty-stencils"><span className="empty-stencil-icon">＋</span><b>Aún no hay formas</b><span>Selecciona una forma y guárdala para reutilizarla.</span><button onClick={saveStencil}>Guardar selección</button></div>}</section>}
          {activeTab === 'Capas' && <section className="layer-list"><div className="group-title">Capas del diagrama<button className="text-action" onClick={() => setLayers((value) => [...value, { id: nextId(), name: `Capa ${value.length + 1}`, visible: true, locked: false }])}>+ Nueva</button></div>{layers.map((layer) => <div className={`layer-row ${activeLayer === layer.id ? 'current' : ''}`} key={layer.id} onClick={() => setActiveLayer(layer.id)}><button className="mini-icon-button" title={layer.visible ? 'Ocultar capa' : 'Mostrar capa'} onClick={(event) => { event.stopPropagation(); setLayers((value) => value.map((item) => item.id === layer.id ? { ...item, visible: !item.visible } : item)); }}><Icon name="eye" /></button><span className="layer-dot" /><span className="layer-name">{layer.name}</span><span className="layer-total">{shapes.filter((shape) => shape.layerId === layer.id).length}</span><button className="mini-icon-button" title={layer.locked ? 'Desbloquear capa' : 'Bloquear capa'} onClick={(event) => { event.stopPropagation(); setLayers((value) => value.map((item) => item.id === layer.id ? { ...item, locked: !item.locked } : item)); }}><Icon name={layer.locked ? 'lock' : 'settings'} size={15} /></button></div>)}</section>}
        </div>
        <div className="left-footer"><div className="avatar-stack"><span>F</span><span>M</span></div><div><b>Espacio personal</b><small>Solo tú puedes ver este archivo</small></div><button className="mini-icon-button" title="Ajustes"><Icon name="settings" /></button></div>
      </aside>

      <section className="canvas-area">
        <div className="canvas-topline"><div className="breadcrumb"><span>Espacio personal</span><span className="crumb-slash">/</span><b>{documentTitle}</b><span className="draft-badge">Borrador</span></div><div className="canvas-actions"><span className="selection-count">{selected.length ? `${selected.length} seleccionado${selected.length === 1 ? '' : 's'}` : 'Lienzo de dibujo'}</span><span className="vertical-divider" /><button className={`mini-icon-button ${rulersVisible ? 'toggled' : ''}`} title="Mostrar reglas" onClick={() => setRulersVisible((value) => !value)}><Icon name="ruler" /></button><button className={`mini-icon-button ${gridVisible ? 'toggled' : ''}`} title="Mostrar cuadrícula" onClick={() => setGridVisible((value) => !value)}><Icon name="grid" /></button></div></div>
        <div className={`canvas-frame ${rulersVisible ? 'with-rulers' : ''}`} onDragOver={(event) => event.preventDefault()} onDrop={handleDrop}>
          {rulersVisible && <><div className="ruler-corner">{unit}</div><div className="top-ruler">{Array.from({ length: 60 }, (_, index) => { const value = index * rulerStepUnits; const world = index * rulerStepPixels; return <span key={index} style={{ left: `${pan.x + world}px` }}>{displayNumber(value)}</span>; })}</div><div className="left-ruler">{Array.from({ length: 32 }, (_, index) => { const value = index * rulerStepUnits; const world = index * rulerStepPixels; return <span key={index} style={{ top: `${pan.y + world}px` }}>{displayNumber(value)}</span>; })}</div></>}
          <svg ref={svgRef} className={`drawing-canvas ${tool === 'hand' || spaceRef.current ? 'hand-cursor' : tool === 'select' ? 'select-cursor' : 'cross-cursor'}`} onClick={onCanvasClick} onDoubleClick={onCanvasDoubleClick} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onContextMenu={(event) => event.preventDefault()}>
            <defs>
              <pattern id="page-grid" width={gridSpacing} height={gridSpacing} patternUnits="userSpaceOnUse"><path d={`M ${gridSpacing} 0 L 0 0 0 ${gridSpacing}`} fill="none" stroke="#e9edf2" strokeWidth="1" /></pattern>
              <marker id="arrow-end" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto" markerUnits="strokeWidth"><path d="M0 0 10 5 0 10Z" fill="#738198" /></marker>
              <filter id="page-shadow" x="-15%" y="-15%" width="130%" height="140%"><feDropShadow dx="0" dy="4" stdDeviation="9" floodColor="#344054" floodOpacity=".12" /></filter>
            </defs>
            <rect className="canvas-background" x="0" y="0" width="100%" height="100%" />
            <g transform={`translate(${pan.x} ${pan.y}) scale(${zoom})`}>
              <rect className="page-surface" x="0" y="0" width={PAGE.width} height={PAGE.height} filter="url(#page-shadow)" />
              {gridVisible && <rect x="0" y="0" width={PAGE.width} height={PAGE.height} fill="url(#page-grid)" pointerEvents="none" />}
              {visibleShapes.filter((shape) => shape.kind === 'connector').map((shape) => <g key={shape.id} data-shape={shape.id} onPointerDown={(event) => { if (tool === 'select') onPointerDown(event as unknown as ReactPointerEvent<SVGSVGElement>); }}><ShapeArtwork shape={shape} selected={selectedIds.includes(shape.id)} unit={unit} pixelsPerUnit={pixelsPerUnit} obstacles={routeObstacles} /></g>)}
              {visibleShapes.filter((shape) => shape.kind !== 'connector').map((shape) => <g key={shape.id} data-shape={shape.id} onPointerDown={(event) => { if (tool === 'select') onPointerDown(event as unknown as ReactPointerEvent<SVGSVGElement>); }}><ShapeArtwork shape={shape} selected={selectedIds.includes(shape.id)} unit={unit} pixelsPerUnit={pixelsPerUnit} obstacles={routeObstacles} /></g>)}
              {selected.filter((shape) => shape.kind === 'connector' && shape.nodes && (shape.connectorStyle === 'bezier' || shape.connectorStyle === 'curved')).map((shape) => <g key={`${shape.id}-editable-segments`}>
                {shape.nodes!.slice(0, -1).map((node, index) => {
                  const next = shape.nodes![index + 1];
                  const cubic: [Point, Point, Point, Point] = [{ x: node.x, y: node.y }, { x: node.outX, y: node.outY }, { x: next.inX, y: next.inY }, { x: next.x, y: next.y }];
                  const mid = cubicPoint(cubic, 0.5);
                  return <g key={`${shape.id}-segment-${index}`}>
                    <path d={`M ${node.x} ${node.y} C ${node.outX} ${node.outY} ${next.inX} ${next.inY} ${next.x} ${next.y}`} className="segment-hit-area" data-shape={shape.id} data-segment={index} onPointerDown={(event) => startSegmentDrag(event, shape.id, index, 'bend')} onDoubleClick={(event) => { event.stopPropagation(); splitSelectedSegment(shape.id, index, worldPoint(event)); }} />
                    <circle cx={mid.x} cy={mid.y} r="7" className="segment-bend-handle" data-shape={shape.id} onPointerDown={(event) => startSegmentDrag(event, shape.id, index, 'bend')} />
                    {activeSegment === index && <>
                      <line x1={node.x} y1={node.y} x2={node.outX} y2={node.outY} className="handle-line" />
                      <line x1={next.x} y1={next.y} x2={next.inX} y2={next.inY} className="handle-line" />
                      <circle cx={node.outX} cy={node.outY} r="5.5" className="control-handle" onPointerDown={(event) => startSegmentDrag(event, shape.id, index, 'cp1')} />
                      <circle cx={next.inX} cy={next.inY} r="5.5" className="control-handle" onPointerDown={(event) => startSegmentDrag(event, shape.id, index, 'cp2')} />
                    </>}
                  </g>;
                })}
                {shape.nodes!.map((node, index) => <circle key={`${shape.id}-node-${index}`} cx={node.x} cy={node.y} r="5.5" className={`curve-node ${activeNodeIndex === index ? 'active' : ''}`} onPointerDown={(event) => startNodeDrag(event, shape.id, index)} />)}
              </g>)}
              {selected.filter((shape) => shape.kind !== 'connector').map((shape) => <g key={`${shape.id}-resize`}>
                <rect x={shape.x + shape.w - 6} y={shape.y + shape.h - 6} width="12" height="12" rx="2" className="resize-handle" onPointerDown={(event) => { event.stopPropagation(); checkpoint(shapes); dragRef.current = { kind: 'resize', id: shape.id, start: worldPoint(event), before: shapes }; const svg = svgRef.current; if (svg) svg.setPointerCapture(event.pointerId); }} />
                <circle cx={shape.x + shape.w / 2} cy={shape.y - 16} r="4.5" className="rotate-handle" onPointerDown={(event) => event.stopPropagation()} />
              </g>)}
              {drawPreview && <ShapeArtwork shape={drawPreview} selected={false} unit={unit} pixelsPerUnit={pixelsPerUnit} obstacles={routeObstacles} />}
              {draftNodes.length > 0 && <g className="draft-connector"><path d={connectorPath(makeNodes(draftNodes), tool === 'bezier' ? 'bezier' : draftStyle, routeObstacles)} fill="none" />{draftNodes.map((node, index) => <circle key={index} cx={node.x} cy={node.y} r="5" />)}</g>}
            </g>
          </svg>
          <div className="canvas-float-tools"><button title="Seleccionar" className={tool === 'select' ? 'active' : ''} onClick={() => setTool('select')}><Icon name="select" /></button><button title="Conector" className={tool === 'connector' ? 'active' : ''} onClick={() => { setTool('connector'); setDraftNodes([]); }}><Icon name="connector" /></button><button title="Curva Bézier" className={tool === 'bezier' ? 'active' : ''} onClick={() => { setTool('bezier'); setDraftNodes([]); }}><Icon name="bezier" /></button></div>
          {sizePosVisible && activeShape && <SizePositionPanel shape={activeShape} activeSegment={activeSegment} unit={unit} pixelsPerUnit={pixelsPerUnit} obstacles={routeObstacles} onChangeShape={changeShape} onClose={() => setSizePosVisible(false)} />}
          <div className="zoom-control"><button title="Alejar" onClick={() => setZoom((value) => Math.max(0.35, value - 0.1))}><Icon name="minus" size={15} /></button><button className="zoom-value" onClick={() => { setZoom(0.74); setPan({ x: 110, y: 66 }); }}>{Math.round(zoom * 100)}%</button><button title="Acercar" onClick={() => setZoom((value) => Math.min(1.8, value + 0.1))}><Icon name="plus" size={15} /></button></div>
        </div>
        <footer className="statusbar"><div><span className="status-green" />{status}<span className="status-separator">·</span><span>{shapes.length} formas</span></div><div><span>{displayNumber(pixelsPerUnit)} px/{unit}</span><span className="status-separator">·</span><span>Unidades: {unit}</span><span className="status-separator">·</span><span>Cuadrícula {gridVisible ? 'activada' : 'oculta'}</span></div></footer>
      </section>

      {inspectorVisible && <aside className="inspector-panel">
        <div className="inspector-tabs"><button className="active">Propiedades</button><button onClick={() => setActiveTab('Capas')}>Diseño</button><button className="inspector-more">•••</button></div>
        {activeShape ? <>
          <div className="inspector-title"><span className={`inspector-shape-icon ${activeShape.kind}`}>{activeShape.kind === 'connector' ? '↗' : activeShape.kind === 'diamond' ? '◇' : '▭'}</span><div><h2>{activeShape.name}</h2><small>{activeShape.kind === 'connector' ? 'Conector' : 'Forma'} · {activeShape.groupId ? 'Agrupado' : 'Capa actual'}</small></div><button className="mini-icon-button" title="Más opciones"><Icon name="menu" /></button></div>
          {activeShape.kind !== 'connector' ? <>
            <section className="inspector-section"><h3>Posición y tamaño <button className="link-icon">⛶</button></h3><div className="field-grid">
              <label><span>X</span><div className="number-input"><input type="number" step="0.1" value={displayPoint(activeShape.x)} onChange={(event) => updateMeasure('x', Number(event.target.value))} /><b>{unit}</b></div></label>
              <label><span>Y</span><div className="number-input"><input type="number" step="0.1" value={displayPoint(activeShape.y)} onChange={(event) => updateMeasure('y', Number(event.target.value))} /><b>{unit}</b></div></label>
              <label><span>Ancho</span><div className="number-input"><input type="number" step="0.1" value={displayPoint(activeShape.w)} onChange={(event) => updateMeasure('w', Number(event.target.value))} /><b>{unit}</b></div></label>
              <label><span>Alto</span><div className="number-input"><input type="number" step="0.1" value={displayPoint(activeShape.h)} onChange={(event) => updateMeasure('h', Number(event.target.value))} /><b>{unit}</b></div></label>
            </div><label className="rotation-field"><span>Rotación</span><div className="number-input"><input type="number" value={activeShape.rotation} onChange={(event) => changeShape(activeShape.id, { rotation: Number(event.target.value) })} /><b>°</b></div></label></section>
            <section className="inspector-section"><h3>Relleno</h3><div className="color-control"><span className="color-swatch" style={{ background: activeShape.fill }} /><input type="color" value={activeShape.fill === 'none' ? '#ffffff' : activeShape.fill} onChange={(event) => changeShape(activeShape.id, { fill: event.target.value })} /><code>{activeShape.fill.toUpperCase()}</code><button className="mini-icon-button" title="Sin relleno" onClick={() => changeShape(activeShape.id, { fill: 'none' })}>◌</button></div><div className="color-presets">{['#e8edff', '#e5f4ef', '#fff1d8', '#fbe8e6', '#ffffff', '#edf0f5'].map((color) => <button key={color} style={{ background: color }} onClick={() => changeShape(activeShape.id, { fill: color })} aria-label={`Color ${color}`} />)}</div></section>
            <section className="inspector-section"><h3>Línea</h3><div className="line-control"><input type="color" value={activeShape.stroke} onChange={(event) => changeShape(activeShape.id, { stroke: event.target.value })} /><span>Color</span><div className="number-input line-weight"><input type="number" min="1" max="10" value={activeShape.strokeWidth} onChange={(event) => changeShape(activeShape.id, { strokeWidth: Number(event.target.value) })} /><b>px</b></div></div></section>
            <section className="inspector-section text-section"><h3>Texto</h3><textarea value={activeShape.text} rows={3} onChange={(event) => changeShape(activeShape.id, { text: event.target.value })} placeholder="Añadir texto" /></section>
          </> : <>
            <section className="inspector-section"><h3>Ruta y medición</h3><div className="measure-card"><div><span>Longitud total</span><strong>{formatMeasure((activeShape.nodes ? connectorLengths(activeShape.nodes, activeShape.connectorStyle ?? 'straight', routeObstacles).reduce((sum, length) => sum + length, 0) : 0) / pixelsPerUnit, unit)}</strong></div><span className="measure-icon">⌁</span></div>
              {activeShape.nodes && activeShape.nodes.length > 2 && <div className="segment-list">{connectorLengths(activeShape.nodes, activeShape.connectorStyle ?? 'straight', routeObstacles).map((length, index) => <div key={index}><span>Tramo {index + 1}</span><b>{formatMeasure(length / pixelsPerUnit, unit)}</b></div>)}</div>}
              <label className="field-label">Tipo de línea<select value={activeShape.connectorStyle ?? 'straight'} onChange={(event) => changeShape(activeShape.id, { connectorStyle: event.target.value as DiagramShape['connectorStyle'] })}><option value="straight">Recta</option><option value="orthogonal">Ortogonal</option><option value="curved">Curva</option><option value="bezier">Bézier editable</option></select></label>
              <label className="field-label">Etiqueta<textarea className="connector-label" rows={2} value={activeShape.text} onChange={(event) => changeShape(activeShape.id, { text: event.target.value })} placeholder="Añadir texto" /></label>
              <div className="line-control connector-line-control"><input type="color" value={activeShape.stroke} onChange={(event) => changeShape(activeShape.id, { stroke: event.target.value })} /><span>Color de línea</span><div className="number-input line-weight"><input type="number" min="1" max="10" value={activeShape.strokeWidth} onChange={(event) => changeShape(activeShape.id, { strokeWidth: Number(event.target.value) })} /><b>px</b></div></div>
              <label className="toggle-row"><span>Medidas en el lienzo</span><input type="checkbox" checked={!!activeShape.showMeasurement} onChange={(event) => changeShape(activeShape.id, { showMeasurement: event.target.checked })} /></label>
              <label className="toggle-row"><span>Flecha al final</span><input type="checkbox" checked={!!activeShape.arrow} onChange={(event) => changeShape(activeShape.id, { arrow: event.target.checked })} /></label>
              {activeShape.nodes && activeSegment !== null && activeSegment < activeShape.nodes.length - 1 && <div className="segment-actions"><b>Tramo {activeSegment + 1} · controles independientes</b><button onClick={() => straightenSegment(activeShape, activeSegment)}>Enderezar tramo</button><button onClick={() => { const nodes = [...activeShape.nodes!]; if (nodes.length <= 2) return; nodes.splice(activeSegment + 1, 1); setActiveSegment(null); changeShape(activeShape.id, { nodes }); }}>Eliminar nodo siguiente</button></div>}
              {activeShape.nodes?.length && <><div className="node-actions"><button onClick={() => { const nodes = [...activeShape.nodes!]; const index = activeNodeIndex ?? nodes.length - 2; if (index <= 0 || index >= nodes.length - 1) return; nodes.splice(index, 1); setActiveNodeIndex(null); changeShape(activeShape.id, { nodes }); }}>− Quitar nodo</button><button onClick={() => { const nodes = [...activeShape.nodes!]; const a = nodes[nodes.length - 2]; const b = nodes[nodes.length - 1]; const point = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; nodes.splice(nodes.length - 1, 0, { ...makeNodes([point])[0], smooth: true }); setActiveNodeIndex(nodes.length - 2); changeShape(activeShape.id, { nodes }); }}>+ Añadir nodo</button></div>{activeNodeIndex !== null && activeShape.nodes[activeNodeIndex] && <button className="smooth-toggle" onClick={() => { const nodes = [...activeShape.nodes!]; nodes[activeNodeIndex] = { ...nodes[activeNodeIndex], smooth: !nodes[activeNodeIndex].smooth }; changeShape(activeShape.id, { nodes }); }}>{activeShape.nodes[activeNodeIndex].smooth ? '↔ Nodo suave' : '⌁ Nodo en esquina'}</button>}</>}
            </section>
          </>}
          <div className="inspector-bottom"><button className="quiet-button full-width" onClick={saveStencil}><Icon name="plus" /> Guardar en mis formas</button></div>
        </> : <>
          {selected.length > 1 ? <div className="multi-selection"><div className="multi-icon"><Icon name="layers" size={22} /></div><h2>{selected.length} elementos seleccionados</h2><p>Alinea, agrupa o cambia el orden de las formas seleccionadas.</p><div className="multi-actions"><button onClick={() => alignSelected('left')}>Alinear a la izquierda</button><button onClick={() => alignSelected('center')}>Centrar horizontalmente</button><button onClick={() => alignSelected('top')}>Alinear arriba</button><button onClick={distributeSelected} disabled={selected.length < 3}>Distribuir horizontalmente</button></div><button className="quiet-button full-width" onClick={groupSelected}>Agrupar selección</button></div> : <>
            <div className="page-properties"><div className="page-icon"><span /><span /></div><div><h2>Configuración de página</h2><small>Diseño del lienzo</small></div></div>
            <section className="inspector-section page-settings"><h3>Unidades y escala</h3><label className="field-label">Unidad de dibujo<select value={unit} onChange={(event) => setUnit(event.target.value as Unit)}>{UNIT_OPTIONS.map((option) => <option key={option} value={option}>{option === 'm' ? 'Metros (m)' : option === 'cm' ? 'Centímetros (cm)' : option === 'mm' ? 'Milímetros (mm)' : option === 'ft' ? 'Pies (ft)' : 'Pulgadas (in)'}</option>)}</select></label><label className="field-label">Escala (px por {unit})<div className="scale-control"><input aria-label="Píxeles por unidad" type="number" min="0.01" step="0.1" value={displayNumber(pixelsPerUnit)} onChange={(event) => { const value = Math.max(0.01, Number(event.target.value) || 0.01); setPixelsPerCm(value / toCentimeters(1, unit)); }} /><span>px/{unit}</span></div></label><label className="field-label">Paso de cuadrícula ({unit})<div className="scale-control"><input aria-label="Paso de cuadrícula" type="number" min="0.01" step="0.1" value={displayNumber(gridStepCm / toCentimeters(1, unit))} onChange={(event) => setGridStepCm(toCentimeters(Math.max(0.01, Number(event.target.value) || 0.01), unit))} /><span>{unit}</span></div></label></section>
            <section className="inspector-section page-settings"><h3>Ajustes del lienzo</h3><label className="toggle-row"><span>Reglas</span><input type="checkbox" checked={rulersVisible} onChange={(event) => setRulersVisible(event.target.checked)} /></label><label className="toggle-row"><span>Cuadrícula</span><input type="checkbox" checked={gridVisible} onChange={(event) => setGridVisible(event.target.checked)} /></label><label className="toggle-row"><span>Ajustar a cuadrícula</span><input type="checkbox" checked={snapGrid} onChange={(event) => setSnapGrid(event.target.checked)} /></label><label className="toggle-row"><span>Ajustar a formas</span><input type="checkbox" checked={snapObjects} onChange={(event) => setSnapObjects(event.target.checked)} /></label><label className="toggle-row"><span>Ajustar puntos de conexión</span><input type="checkbox" checked={snapConnections} onChange={(event) => setSnapConnections(event.target.checked)} /></label></section>
            <section className="inspector-section"><h3>Conectores</h3><label className="field-label">Estilo predeterminado<select value={draftStyle} onChange={(event) => setDraftStyle(event.target.value as typeof draftStyle)}><option value="orthogonal">Ortogonal</option><option value="straight">Recto</option><option value="curved">Curvo</option></select></label><label className="toggle-row"><span>Mostrar medidas Bézier</span><input type="checkbox" checked={showMeasurements} onChange={(event) => setShowMeasurements(event.target.checked)} /></label></section>
          </>}
        </>}
      </aside>}
    </main>
  </div>;
}
