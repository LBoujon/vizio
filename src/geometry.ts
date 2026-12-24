export type Unit = 'm' | 'cm' | 'mm' | 'ft' | 'in';
export type ShapeKind = 'rect' | 'rounded' | 'ellipse' | 'diamond' | 'triangle' | 'parallelogram' | 'document' | 'cylinder' | 'cloud' | 'terminator' | 'connector';
export type ConnectorStyle = 'straight' | 'orthogonal' | 'curved' | 'bezier';

export type Point = { x: number; y: number };
export type CurveNode = Point & {
  inX: number;
  inY: number;
  outX: number;
  outY: number;
  smooth: boolean;
  attached?: string;
};
export type OrthogonalObstacle = { id: string; x: number; y: number; w: number; h: number; rotation?: number };

export type DiagramShape = {
  id: string;
  kind: ShapeKind;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  fill: string;
  stroke: string;
  strokeWidth: number;
  text: string;
  layerId: string;
  groupId?: string;
  nodes?: CurveNode[];
  connectorStyle?: ConnectorStyle;
  arrow?: boolean;
  showMeasurement?: boolean;
  fontFamily?: string;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  textColor?: string;
  textAlign?: 'left' | 'center' | 'right' | 'justify';
  verticalAlign?: 'top' | 'middle' | 'bottom';
  textRotation?: 0 | 90 | 270;
  strokeDash?: 'solid' | 'dash' | 'dot' | 'dashdot';
  opacity?: number;
  cornerRadius?: number;
};

export type Layer = { id: string; name: string; visible: boolean; locked: boolean; opacity?: number };

export const UNIT_OPTIONS: Unit[] = ['m', 'cm', 'mm', 'ft', 'in'];
const CM_PER_UNIT: Record<Unit, number> = { m: 100, cm: 1, mm: 0.1, ft: 30.48, in: 2.54 };

export function fromCentimeters(value: number, unit: Unit): number {
  return value / CM_PER_UNIT[unit];
}

export function toCentimeters(value: number, unit: Unit): number {
  return value * CM_PER_UNIT[unit];
}

export function formatMeasure(value: number, unit: Unit): string {
  const digits = unit === 'mm' ? 0 : unit === 'cm' ? 1 : 2;
  return `${value.toFixed(digits)} ${unit}`;
}

export function niceStep(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalized = value / magnitude;
  const factor = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return factor * magnitude;
}

export function makeNodes(points: Point[], attachments: Array<string | undefined> = []): CurveNode[] {
  return points.map((point, index) => {
    const previous = points[Math.max(0, index - 1)];
    const next = points[Math.min(points.length - 1, index + 1)];
    const dx = (next.x - previous.x) / 6;
    const dy = (next.y - previous.y) / 6;
    return {
      ...point,
      inX: point.x - dx,
      inY: point.y - dy,
      outX: point.x + dx,
      outY: point.y + dy,
      smooth: false,
      attached: attachments[index],
    };
  });
}

export function nodeToCubic(start: CurveNode, end: CurveNode): [Point, Point, Point, Point] {
  return [
    { x: start.x, y: start.y },
    { x: start.outX, y: start.outY },
    { x: end.inX, y: end.inY },
    { x: end.x, y: end.y },
  ];
}

function derivative(points: [Point, Point, Point, Point], t: number): Point {
  const u = 1 - t;
  const [p0, p1, p2, p3] = points;
  return {
    x: 3 * u * u * (p1.x - p0.x) + 6 * u * t * (p2.x - p1.x) + 3 * t * t * (p3.x - p2.x),
    y: 3 * u * u * (p1.y - p0.y) + 6 * u * t * (p2.y - p1.y) + 3 * t * t * (p3.y - p2.y),
  };
}

function speed(points: [Point, Point, Point, Point], t: number): number {
  const d = derivative(points, t);
  return Math.hypot(d.x, d.y);
}

const GAUSS_NODES = [
  -0.9602898564975363, -0.7966664774136267, -0.5255324099163290, -0.1834346424956498,
  0.1834346424956498, 0.5255324099163290, 0.7966664774136267, 0.9602898564975363,
];
const GAUSS_WEIGHTS = [
  0.1012285362903763, 0.2223810344533745, 0.3137066458778873, 0.3626837833783620,
  0.3626837833783620, 0.3137066458778873, 0.2223810344533745, 0.1012285362903763,
];

function gaussLength(points: [Point, Point, Point, Point], a: number, b: number): number {
  const middle = (a + b) / 2;
  const half = (b - a) / 2;
  let sum = 0;
  for (let index = 0; index < GAUSS_NODES.length; index += 1) {
    sum += GAUSS_WEIGHTS[index] * speed(points, middle + half * GAUSS_NODES[index]);
  }
  return half * sum;
}

function adaptiveGaussLength(
  points: [Point, Point, Point, Point],
  a: number,
  b: number,
  whole: number,
  depth: number,
): number {
  const middle = (a + b) / 2;
  const left = gaussLength(points, a, middle);
  const right = gaussLength(points, middle, b);
  const refined = left + right;
  if (depth <= 0 || Math.abs(refined - whole) <= 1e-9 * Math.max(1, refined)) return refined;
  return adaptiveGaussLength(points, a, middle, left, depth - 1)
    + adaptiveGaussLength(points, middle, b, right, depth - 1);
}

export function cubicLength(points: [Point, Point, Point, Point]): number {
  return adaptiveGaussLength(points, 0, 1, gaussLength(points, 0, 1), 16);
}

export function cubicPoint(points: [Point, Point, Point, Point], t: number): Point {
  const u = 1 - t;
  const [p0, p1, p2, p3] = points;
  return {
    x: u ** 3 * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t ** 3 * p3.x,
    y: u ** 3 * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t ** 3 * p3.y,
  };
}

export function splitCubic(points: [Point, Point, Point, Point], t: number): [[Point, Point, Point, Point], [Point, Point, Point, Point]] {
  const mix = (a: Point, b: Point): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const [p0, p1, p2, p3] = points;
  const a = mix(p0, p1);
  const b = mix(p1, p2);
  const c = mix(p2, p3);
  const d = mix(a, b);
  const e = mix(b, c);
  const point = mix(d, e);
  return [[p0, a, d, point], [point, e, c, p3]];
}

function routeBounds(obstacle: OrthogonalObstacle, padding: number) {
  const angle = (obstacle.rotation ?? 0) * Math.PI / 180;
  const width = Math.abs(obstacle.w * Math.cos(angle)) + Math.abs(obstacle.h * Math.sin(angle));
  const height = Math.abs(obstacle.w * Math.sin(angle)) + Math.abs(obstacle.h * Math.cos(angle));
  const cx = obstacle.x + obstacle.w / 2;
  const cy = obstacle.y + obstacle.h / 2;
  return { x: cx - width / 2 - padding, y: cy - height / 2 - padding, w: width + padding * 2, h: height + padding * 2 };
}

function pointInside(point: Point, box: { x: number; y: number; w: number; h: number }): boolean {
  const epsilon = 1e-7;
  return point.x > box.x + epsilon && point.x < box.x + box.w - epsilon
    && point.y > box.y + epsilon && point.y < box.y + box.h - epsilon;
}

function clearSegment(a: Point, b: Point, boxes: Array<{ x: number; y: number; w: number; h: number }>): boolean {
  const epsilon = 1e-7;
  if (Math.abs(a.y - b.y) < epsilon) {
    const left = Math.min(a.x, b.x);
    const right = Math.max(a.x, b.x);
    return !boxes.some((box) => a.y > box.y + epsilon && a.y < box.y + box.h - epsilon
      && right > box.x + epsilon && left < box.x + box.w - epsilon);
  }
  const top = Math.min(a.y, b.y);
  const bottom = Math.max(a.y, b.y);
  return !boxes.some((box) => a.x > box.x + epsilon && a.x < box.x + box.w - epsilon
    && bottom > box.y + epsilon && top < box.y + box.h - epsilon);
}

function heapPush(heap: Array<{ state: number; score: number; priority: number }>, entry: { state: number; score: number; priority: number }) {
  let index = heap.length;
  heap.push(entry);
  while (index > 0) {
    const parent = Math.floor((index - 1) / 2);
    if (heap[parent].priority <= entry.priority) break;
    heap[index] = heap[parent];
    index = parent;
  }
  heap[index] = entry;
}

function heapPop(heap: Array<{ state: number; score: number; priority: number }>) {
  const first = heap[0];
  const last = heap.pop();
  if (heap.length && last) {
    let index = 0;
    while (true) {
      const left = index * 2 + 1;
      const right = left + 1;
      if (left >= heap.length) break;
      const child = right < heap.length && heap[right].priority < heap[left].priority ? right : left;
      if (heap[child].priority >= last.priority) break;
      heap[index] = heap[child];
      index = child;
    }
    heap[index] = last;
  }
  return first;
}

export function orthogonalRoute(
  start: CurveNode,
  end: CurveNode,
  obstacles: OrthogonalObstacle[] = [],
): Point[] {
  if (start.x === end.x && start.y === end.y) return [{ x: start.x, y: start.y }];
  const ignored = new Set([start.attached, end.attached]);
  const boxes = obstacles.filter((obstacle) => !ignored.has(obstacle.id)).map((obstacle) => routeBounds(obstacle, 18))
    .filter((box) => !pointInside(start, box) && !pointInside(end, box));
  const normalize = (value: number) => Math.round(value * 1e5) / 1e5;
  const xs = [...new Set([start.x, end.x, ...boxes.flatMap((box) => [box.x, box.x + box.w])].map(normalize))].sort((a, b) => a - b);
  const ys = [...new Set([start.y, end.y, ...boxes.flatMap((box) => [box.y, box.y + box.h])].map(normalize))].sort((a, b) => a - b);
  const graph: Array<Array<{ to: number; direction: 1 | 2; distance: number }>> = Array.from({ length: xs.length * ys.length }, () => []);
  const pointIndex = (xIndex: number, yIndex: number) => yIndex * xs.length + xIndex;
  const pointAt = (index: number): Point => ({ x: xs[index % xs.length], y: ys[Math.floor(index / xs.length)] });
  const valid = (index: number) => !boxes.some((box) => pointInside(pointAt(index), box));
  const link = (aIndex: number, bIndex: number, direction: 1 | 2) => {
    const a = pointAt(aIndex);
    const b = pointAt(bIndex);
    if (!valid(aIndex) || !valid(bIndex) || !clearSegment(a, b, boxes)) return;
    const distance = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    graph[aIndex].push({ to: bIndex, direction, distance });
    graph[bIndex].push({ to: aIndex, direction, distance });
  };
  for (let yIndex = 0; yIndex < ys.length; yIndex += 1) {
    let previous = -1;
    for (let xIndex = 0; xIndex < xs.length; xIndex += 1) {
      const index = pointIndex(xIndex, yIndex);
      if (!valid(index)) { previous = -1; continue; }
      if (previous >= 0) link(previous, index, 1);
      previous = index;
    }
  }
  for (let xIndex = 0; xIndex < xs.length; xIndex += 1) {
    let previous = -1;
    for (let yIndex = 0; yIndex < ys.length; yIndex += 1) {
      const index = pointIndex(xIndex, yIndex);
      if (!valid(index)) { previous = -1; continue; }
      if (previous >= 0) link(previous, index, 2);
      previous = index;
    }
  }
  const xStart = xs.indexOf(normalize(start.x));
  const yStart = ys.indexOf(normalize(start.y));
  const xEnd = xs.indexOf(normalize(end.x));
  const yEnd = ys.indexOf(normalize(end.y));
  const startIndex = pointIndex(xStart, yStart);
  const endIndex = pointIndex(xEnd, yEnd);
  const stateCount = graph.length * 3;
  const distances = new Float64Array(stateCount).fill(Number.POSITIVE_INFINITY);
  const previous = new Int32Array(stateCount).fill(-1);
  const startState = startIndex * 3;
  const queue: Array<{ state: number; score: number; priority: number }> = [];
  distances[startState] = 0;
  heapPush(queue, { state: startState, score: 0, priority: Math.abs(start.x - end.x) + Math.abs(start.y - end.y) });
  let goalState = -1;
  while (queue.length) {
    const current = heapPop(queue)!;
    if (current.score !== distances[current.state]) continue;
    const currentIndex = Math.floor(current.state / 3);
    const currentDirection = (current.state % 3) as 0 | 1 | 2;
    if (currentIndex === endIndex) { goalState = current.state; break; }
    for (const edge of graph[currentIndex]) {
      const nextState = edge.to * 3 + edge.direction;
      const bendCost = currentDirection && currentDirection !== edge.direction ? 12 : 0;
      const nextScore = current.score + edge.distance + bendCost;
      if (nextScore >= distances[nextState]) continue;
      distances[nextState] = nextScore;
      previous[nextState] = current.state;
      const point = pointAt(edge.to);
      const heuristic = Math.abs(point.x - end.x) + Math.abs(point.y - end.y);
      heapPush(queue, { state: nextState, score: nextScore, priority: nextScore + heuristic });
    }
  }
  if (goalState < 0) throw new Error('No se pudo encontrar una ruta ortogonal alrededor de las formas visibles.');
  const route: Point[] = [];
  for (let state = goalState; state >= 0; state = previous[state]) {
    route.push(pointAt(Math.floor(state / 3)));
    if (state === startState) break;
  }
  route.reverse();
  return route.filter((point, index) => index === 0 || index === route.length - 1
    || !((point.x === route[index - 1].x && point.x === route[index + 1].x)
      || (point.y === route[index - 1].y && point.y === route[index + 1].y)));
}

export function connectorPath(nodes: CurveNode[], style: ConnectorStyle, obstacles: OrthogonalObstacle[] = []): string {
  if (nodes.length < 2) return '';
  const first = nodes[0];
  if (style === 'straight') return `M ${first.x} ${first.y} ${nodes.slice(1).map((node) => `L ${node.x} ${node.y}`).join(' ')}`;
  if (style === 'orthogonal') {
    return nodes.slice(1).map((node, index) => {
      const route = orthogonalRoute(nodes[index], node, obstacles);
      return route.slice(1).map((point) => `L ${point.x} ${point.y}`).join(' ');
    }).reduce((path, segment) => `${path} ${segment}`, `M ${first.x} ${first.y}`);
  }
  let path = `M ${first.x} ${first.y}`;
  for (let i = 1; i < nodes.length; i += 1) {
    const [, p1, p2, p3] = nodeToCubic(nodes[i - 1], nodes[i]);
    path += ` C ${p1.x} ${p1.y} ${p2.x} ${p2.y} ${p3.x} ${p3.y}`;
  }
  return path;
}

export function connectorLengths(nodes: CurveNode[], style: ConnectorStyle, obstacles: OrthogonalObstacle[] = []): number[] {
  if (nodes.length < 2) return [];
  if (style === 'straight') {
    return nodes.slice(1).map((node, index) => Math.hypot(node.x - nodes[index].x, node.y - nodes[index].y));
  }
  if (style === 'orthogonal') {
    return nodes.slice(1).map((node, index) => {
      const route = orthogonalRoute(nodes[index], node, obstacles);
      return route.slice(1).reduce((sum, point, routeIndex) => sum + Math.hypot(point.x - route[routeIndex].x, point.y - route[routeIndex].y), 0);
    });
  }
  return nodes.slice(1).map((node, index) => cubicLength(nodeToCubic(nodes[index], node)));
}
