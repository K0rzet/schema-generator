import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent } from 'react';

// ─── Types ───────────────────────────────────────────────────────────────────

type FlowNodeType =
  | 'start' | 'end' | 'process' | 'decision'
  | 'io' | 'subprocess' | 'connector';

interface FlowNodeInput {
  id: string;
  type: FlowNodeType;
  label: string;
  description?: string;
}

interface FlowEdge {
  from: string;
  to: string;
  label?: string;
}

interface FlowDocument {
  title: string;
  description?: string;
  nodes: FlowNodeInput[];
  edges: FlowEdge[];
}

interface FlowElement extends FlowNodeInput {
  x: number; y: number; w: number; h: number; rank: number;
  descLines: string[];
}

// Per-edge bend overrides (content-space).
// topX : x of the first vertical segment (exit from source area)
// midY : y of the horizontal middle segment
// botX : x of the last vertical segment (entry to target area)
interface EdgeBend { midY?: number; topX?: number; botX?: number }
type EdgeBends = Record<string, EdgeBend>;
type EdgeLabelOffsets = Record<string, { dx: number; dy: number }>;

interface FlowSettings {
  fontSize: number;
  nodeMinW: number;
  nodeMinH: number;
  gapX: number;
  gapY: number;
  arrowStroke: number;
  labelSize: number;
}

type FlowNodeColors = { stroke: string; fill: string };
type FlowNodeScheme  = Record<FlowNodeType, FlowNodeColors>;

interface FlowColorScheme {
  id: string;
  label: string;
  nodes: FlowNodeScheme;
  edgeColor: string;
}

type PositionOverrides = Record<string, { x: number; y: number }>;
type ElementColors    = Record<string, FlowNodeColors>;
type ViewTransform    = { x: number; y: number; scale: number };
type SidebarResize    = { side: 'left' | 'right'; mx0: number; width0: number };

// ─── Color presets ────────────────────────────────────────────────────────────

const NODE_TYPES: FlowNodeType[] = ['start','end','process','decision','io','subprocess','connector'];

const PRESETS: FlowColorScheme[] = [
  {
    id: 'bw', label: 'Ч/Б',
    nodes: {
      start:      { stroke: '#111111', fill: '#ffffff' },
      end:        { stroke: '#111111', fill: '#ffffff' },
      process:    { stroke: '#111111', fill: '#ffffff' },
      decision:   { stroke: '#111111', fill: '#ffffff' },
      io:         { stroke: '#111111', fill: '#ffffff' },
      subprocess: { stroke: '#111111', fill: '#ffffff' },
      connector:  { stroke: '#111111', fill: '#ffffff' },
    },
    edgeColor: '#333333',
  },
  {
    id: 'colorful', label: 'Цветная',
    nodes: {
      start:      { stroke: '#2d8a4e', fill: '#f0fbf5' },
      end:        { stroke: '#b03030', fill: '#fef6f6' },
      process:    { stroke: '#2b5797', fill: '#f0f5ff' },
      decision:   { stroke: '#7b5a00', fill: '#fffdf0' },
      io:         { stroke: '#6b4c9a', fill: '#faf4ff' },
      subprocess: { stroke: '#0e6a6a', fill: '#f0fafa' },
      connector:  { stroke: '#555555', fill: '#f5f5f5' },
    },
    edgeColor: '#4a6a8a',
  },
  {
    id: 'ocean', label: 'Океан',
    nodes: {
      start:      { stroke: '#0f6e8c', fill: '#eef8fb' },
      end:        { stroke: '#0a4a6e', fill: '#ebf4fa' },
      process:    { stroke: '#1a7ca8', fill: '#edf6fb' },
      decision:   { stroke: '#0b5278', fill: '#e8f3fa' },
      io:         { stroke: '#147090', fill: '#ecf6fb' },
      subprocess: { stroke: '#006485', fill: '#e8f5fa' },
      connector:  { stroke: '#2c6882', fill: '#eef5f9' },
    },
    edgeColor: '#1a5888',
  },
  {
    id: 'forest', label: 'Лес',
    nodes: {
      start:      { stroke: '#246b1a', fill: '#eef9ea' },
      end:        { stroke: '#5a4800', fill: '#faf8ea' },
      process:    { stroke: '#1e6638', fill: '#eaf5ef' },
      decision:   { stroke: '#4a6400', fill: '#f3f8e8' },
      io:         { stroke: '#145c3c', fill: '#e8f5ef' },
      subprocess: { stroke: '#3c5000', fill: '#f1f6e6' },
      connector:  { stroke: '#485428', fill: '#f2f4ec' },
    },
    edgeColor: '#305a28',
  },
  {
    id: 'warm', label: 'Закат',
    nodes: {
      start:      { stroke: '#286e18', fill: '#eff9e9' },
      end:        { stroke: '#b03030', fill: '#fef0f0' },
      process:    { stroke: '#9a4000', fill: '#fff3ea' },
      decision:   { stroke: '#7b3800', fill: '#fff7f0' },
      io:         { stroke: '#8a400e', fill: '#fdf3e8' },
      subprocess: { stroke: '#a0520a', fill: '#fef5ea' },
      connector:  { stroke: '#6c4838', fill: '#f9f2ee' },
    },
    edgeColor: '#8a4820',
  },
];

const DEFAULT_PRESET = PRESETS[0]; // Ч/Б is default

// ─── Layout settings ──────────────────────────────────────────────────────────

const DEFAULT_SETTINGS: FlowSettings = {
  fontSize: 15, nodeMinW: 200, nodeMinH: 76,
  gapX: 80, gapY: 80, arrowStroke: 1.8, labelSize: 12,
};

// ─── Sample document (no color fields) ───────────────────────────────────────

const SAMPLE_FLOW: FlowDocument = {
  title: 'Авторизация пользователя',
  nodes: [
    { id: 'start',      type: 'start',    label: 'Начало' },
    { id: 'input',      type: 'io',       label: 'Ввод логина\nи пароля' },
    { id: 'find_user',  type: 'decision', label: 'Пользователь\nнайден?' },
    { id: 'check_pass', type: 'decision', label: 'Пароль\nверный?' },
    { id: 'session',    type: 'subprocess', label: 'Создать сессию' },
    { id: 'err_user',   type: 'process',  label: 'Ошибка:\nпользователь не найден' },
    { id: 'err_pass',   type: 'process',  label: 'Ошибка:\nневерный пароль' },
    { id: 'end_ok',     type: 'end',      label: 'Вход выполнен' },
    { id: 'end_err',    type: 'end',      label: 'Отказано' },
  ],
  edges: [
    { from: 'start',      to: 'input' },
    { from: 'input',      to: 'find_user' },
    { from: 'find_user',  to: 'check_pass', label: 'Да' },
    { from: 'find_user',  to: 'err_user',   label: 'Нет' },
    { from: 'check_pass', to: 'session',    label: 'Да' },
    { from: 'check_pass', to: 'err_pass',   label: 'Нет' },
    { from: 'session',    to: 'end_ok' },
    { from: 'err_user',   to: 'end_err' },
    { from: 'err_pass',   to: 'end_err' },
  ],
};

const SAMPLE_JSON = JSON.stringify(SAMPLE_FLOW, null, 2);

const AI_PROMPT = `Сгенерируй JSON блок-схемы алгоритма строго по шаблону ниже.

ШАБЛОН:
{
  "title": "Название",
  "nodes": [
    { "id": "start",  "type": "start",    "label": "Начало" },
    { "id": "input",  "type": "io",       "label": "Ввод данных" },
    { "id": "check",  "type": "decision", "label": "Условие?" },
    { "id": "action", "type": "process",  "label": "Действие" },
    { "id": "fn",     "type": "subprocess","label": "Вызов функции" },
    { "id": "output", "type": "io",       "label": "Вывод" },
    { "id": "end",    "type": "end",      "label": "Конец" }
  ],
  "edges": [
    { "from": "start",  "to": "input" },
    { "from": "input",  "to": "check" },
    { "from": "check",  "to": "action", "label": "Да" },
    { "from": "check",  "to": "end",    "label": "Нет" },
    { "from": "action", "to": "output" },
    { "from": "output", "to": "end" }
  ]
}

ТИПЫ УЗЛОВ: start, end, process, decision, io, subprocess, connector
ПРАВИЛА:
- ID: уникальные, без пробелов
- label: короткий текст; "\\n" = перенос строки
- decision: ровно 2 исходящих ребра, label "Да" и "Нет"
- start: нет входящих; end: нет исходящих
- process: одно действие в прямоугольнике
- io: ввод или вывод данных
- subprocess: вызов отдельной процедуры/подпроцесса
- connector: переход между частями большой схемы
- Цикл оформляй через decision и обратную стрелку, если цикл нужен по смыслу
- Нет координат, нет цветов, нет description
- Не создавай циклы (граф должен быть DAG)

Алгоритм: [ВСТАВЬ ОПИСАНИЕ]`;

// ─── Helpers ─────────────────────────────────────────────────────────────────

function isFlowDoc(v: unknown): v is FlowDocument {
  if (!v || typeof v !== 'object') return false;
  const d = v as Partial<FlowDocument>;
  return typeof d.title === 'string' && Array.isArray(d.nodes) && Array.isArray(d.edges);
}

function splitLines(text: string): string[] {
  return (text ?? '').split(/\\n|\n/).filter(Boolean);
}

// Wrap plain text to fit within maxChars per line
function wrapText(text: string, maxChars: number): string[] {
  if (!text) return [];
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (test.length > maxChars && line) { lines.push(line); line = word; }
    else line = test;
  }
  if (line) lines.push(line);
  return lines;
}

interface NodeSizeResult { w: number; h: number; descLines: string[] }

function computeNodeSize(n: FlowNodeInput, s: FlowSettings): NodeSizeResult {
  if (n.type === 'connector') return { w: 60, h: 60, descLines: [] };

  const labelLines = splitLines(n.label);
  const maxLabelChars = Math.max(...labelLines.map((l) => l.length), 1);
  const textW = maxLabelChars * s.fontSize * 0.6 + 56;

  const base = n.type === 'decision' ? s.nodeMinW + 60 : s.nodeMinW;
  // Cap max width so descriptions wrap rather than stretch infinitely
  let w = n.type === 'decision'
    ? Math.min(480, Math.max(base, textW * 1.7))
    : Math.min(480, Math.max(base, textW));

  const descFontSize = s.fontSize - 2;
  // For diamond, usable text width ≈ 55% of bounding box
  const usableW = n.type === 'decision' ? w * 0.55 : w - 36;
  const descCharsPerLine = Math.max(14, Math.floor(usableW / (descFontSize * 0.58)));
  const descLines = n.description ? wrapText(n.description, descCharsPerLine) : [];

  const lh     = s.fontSize + 7;
  const descLh = descFontSize + 5;
  const labelH = labelLines.length * lh;
  const descH  = descLines.length > 0 ? descLines.length * descLh + 8 : 0;
  const contentH = labelH + descH;

  let h: number;
  if (n.type === 'start' || n.type === 'end') {
    h = Math.max(54, Math.round(s.fontSize * 2.8));
  } else if (n.type === 'decision') {
    h = Math.max(s.nodeMinH + 20, contentH * 2 + 20);
  } else {
    h = Math.max(s.nodeMinH, contentH + 32);
  }

  return { w, h, descLines };
}

// ─── Layout ──────────────────────────────────────────────────────────────────

function computeLayout(doc: FlowDocument, s: FlowSettings, overrides: PositionOverrides): FlowElement[] {
  const { nodes, edges } = doc;
  if (!nodes.length) return [];

  const nodeSet = new Set(nodes.map((n) => n.id));
  const validEdges = edges.filter((e) => nodeSet.has(e.from) && nodeSet.has(e.to) && e.from !== e.to);

  const predOf = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
  const succOf = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
  const inDeg  = new Map<string, number>(nodes.map((n) => [n.id, 0]));

  validEdges.forEach((e) => {
    predOf.get(e.to)!.push(e.from);
    succOf.get(e.from)!.push(e.to);
    inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1);
  });

  const ranks = new Map<string, number>();
  const rem   = new Map(inDeg);
  const queue: string[] = nodes.filter((n) => inDeg.get(n.id) === 0).map((n) => n.id);
  if (!queue.length) queue.push(nodes[0].id);

  while (queue.length) {
    const id = queue.shift()!;
    if (ranks.has(id)) continue;
    const predRanks = (predOf.get(id) ?? []).filter((p) => ranks.has(p)).map((p) => ranks.get(p)!);
    ranks.set(id, predRanks.length ? Math.max(...predRanks) + 1 : 0);
    for (const nx of succOf.get(id) ?? []) {
      const d = (rem.get(nx) ?? 1) - 1;
      rem.set(nx, d);
      if (d <= 0 && !ranks.has(nx)) queue.push(nx);
    }
  }
  nodes.forEach((n) => { if (!ranks.has(n.id)) ranks.set(n.id, 0); });

  const byRank = new Map<number, string[]>();
  nodes.forEach((n) => {
    const r = ranks.get(n.id)!;
    if (!byRank.has(r)) byRank.set(r, []);
    byRank.get(r)!.push(n.id);
  });
  const sortedRanks = [...byRank.keys()].sort((a, b) => a - b);

  const posInRank = new Map<string, number>();
  sortedRanks.forEach((r) => {
    const rNodes = byRank.get(r)!;
    const prevNodes = byRank.get(r - 1) ?? [];
    const bary = (id: string) => {
      const preds = (predOf.get(id) ?? []).filter((p) => prevNodes.includes(p));
      return preds.length
        ? preds.reduce((sum, p) => sum + (posInRank.get(p) ?? 0), 0) / preds.length
        : rNodes.indexOf(id);
    };
    rNodes.sort((a, b) => bary(a) - bary(b));
    rNodes.forEach((id, i) => posInRank.set(id, i));
  });

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const sizeCache = new Map(nodes.map((n) => [n.id, computeNodeSize(n, s)]));
  const sz = (id: string) => sizeCache.get(id)!;

  const rowH = new Map(sortedRanks.map((r) => [r, Math.max(...byRank.get(r)!.map((id) => sz(id).h))]));
  const rankW = new Map(sortedRanks.map((r) => {
    const rn = byRank.get(r)!;
    return [r, rn.reduce((sum, id) => sum + sz(id).w, 0) + s.gapX * Math.max(0, rn.length - 1)];
  }));
  const maxRW  = Math.max(...[...rankW.values()]);
  const MARGIN = 80;

  const rankBaseY = new Map<number, number>();
  let y = MARGIN + 56;
  sortedRanks.forEach((r) => { rankBaseY.set(r, y); y += rowH.get(r)! + s.gapY; });

  const autoPos = new Map<string, { x: number; y: number }>();
  sortedRanks.forEach((r) => {
    const rNodes = byRank.get(r)!;
    const rw = rankW.get(r)!;
    const startX = MARGIN + (maxRW - rw) / 2;
    let cx = startX;
    const ry = rankBaseY.get(r)!;
    const rh = rowH.get(r)!;
    rNodes.forEach((id) => {
      const { w, h } = sz(id);
      autoPos.set(id, { x: cx, y: ry + (rh - h) / 2 });
      cx += w + s.gapX;
    });
  });

  // suppress unused variable warning
  void nodeMap;

  return nodes.map((n) => {
    const p = autoPos.get(n.id) ?? { x: MARGIN, y: MARGIN };
    const { w, h, descLines } = sz(n.id);
    const ov = overrides[n.id];
    return { ...n, x: ov?.x ?? p.x, y: ov?.y ?? p.y, w, h, rank: ranks.get(n.id) ?? 0, descLines };
  });
}

// ─── Edge routing ────────────────────────────────────────────────────────────

function clamp(n: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, n));
}

function orthPath(points: { x: number; y: number }[]): string {
  if (points.length < 2) return '';
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a.x !== b.x) d += ` H ${b.x}`;
    if (a.y !== b.y) d += ` V ${b.y}`;
  }
  return d;
}

function cleanOrthPoints(points: { x: number; y: number }[]) {
  const out: { x: number; y: number }[] = [];
  for (const p of points) {
    const prev = out[out.length - 1];
    if (!prev || prev.x !== p.x || prev.y !== p.y) out.push(p);
  }
  return out.filter((p, i, arr) => {
    if (i === 0 || i === arr.length - 1) return true;
    const a = arr[i - 1];
    const b = arr[i + 1];
    return !(a.x === p.x && p.x === b.x) && !(a.y === p.y && p.y === b.y);
  });
}

type RectSide = 'top' | 'right' | 'bottom' | 'left';
type SideAnchor = { x: number; y: number; side: RectSide };

function centerOnSide(el: FlowElement, side: RectSide): SideAnchor {
  const cx = el.x + el.w / 2;
  const cy = el.y + el.h / 2;
  switch (side) {
    case 'top': return { x: cx, y: el.y, side };
    case 'bottom': return { x: cx, y: el.y + el.h, side };
    case 'left': return { x: el.x, y: cy, side };
    case 'right': return { x: el.x + el.w, y: cy, side };
  }
}

/** Which side faces the approach / exit direction (always center of that side). */
function pickSide(el: FlowElement, point: { x: number; y: number }, role: 'exit' | 'entry'): RectSide {
  const cx = el.x + el.w / 2;
  const cy = el.y + el.h / 2;
  const dx = point.x - cx;
  const dy = point.y - cy;
  if (role === 'exit') {
    if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'right' : 'left';
    return dy > 0 ? 'bottom' : 'top';
  }
  if (Math.abs(dx) > Math.abs(dy)) return dx < 0 ? 'left' : 'right';
  return dy < 0 ? 'top' : 'bottom';
}

function sideTowardLane(el: FlowElement, laneX: number): RectSide {
  return laneX < el.x + el.w / 2 ? 'left' : 'right';
}

/** Orthogonal path points: side-center exit → bends → side-center entry. */
function routeBentPathPoints(
  start: SideAnchor, end: SideAnchor,
  topX: number, botX: number, midY: number,
): { x: number; y: number }[] {
  const pts: { x: number; y: number }[] = [{ x: start.x, y: start.y }];

  if (start.side === 'left' || start.side === 'right') {
    if (pts[pts.length - 1].y !== midY) pts.push({ x: start.x, y: midY });
    if (pts[pts.length - 1].x !== topX) pts.push({ x: topX, y: midY });
  } else {
    if (pts[pts.length - 1].x !== topX) pts.push({ x: topX, y: start.y });
    if (pts[pts.length - 1].y !== midY) pts.push({ x: topX, y: midY });
  }

  if (pts[pts.length - 1].x !== botX) pts.push({ x: botX, y: midY });

  const last = pts[pts.length - 1];
  if (end.side === 'left' || end.side === 'right') {
    if (last.x !== end.x) pts.push({ x: end.x, y: last.y });
    if (pts[pts.length - 1].y !== end.y) pts.push({ x: end.x, y: end.y });
  } else {
    if (last.y !== end.y) pts.push({ x: last.x, y: end.y });
    if (pts[pts.length - 1].x !== end.x) pts.push({ x: end.x, y: end.y });
  }

  return cleanOrthPoints(pts);
}

// ─── Edge label placement ─────────────────────────────────────────────────────

/** Fixed gap from arrow line to the nearest text baseline (px). */
const FLOW_LABEL_GAP = 10;
/** Horizontal stagger between sibling edge labels on the same bus (px). */
const FLOW_LABEL_SIBLING_DX = 18;

function resolveFlowLabelPosition(
  fwdIdx: number,
  fwdCount: number,
  isBack: boolean,
  isBypassLane: boolean,
  seg: EdgeRoute['seg'],
  points: { x: number; y: number }[],
) {
  const siblingDx = fwdCount > 1 ? (fwdIdx - (fwdCount - 1) / 2) * FLOW_LABEL_SIBLING_DX : 0;

  if (seg) {
    if (isBypassLane) {
      const x = seg.topX + (isBack ? -FLOW_LABEL_GAP * 3 : FLOW_LABEL_GAP * 3) + siblingDx;
      return { x, bottomLineY: seg.midY, beside: true as const };
    }
    const hasHorizBus = Math.abs(seg.topX - seg.botX) > 2;
    if (hasHorizBus) {
      const x = (seg.topX + seg.botX) / 2 + siblingDx;
      return { x, bottomLineY: seg.midY - FLOW_LABEL_GAP, beside: false as const };
    }
    const x = seg.topX + FLOW_LABEL_GAP * 2 + siblingDx;
    return { x, bottomLineY: seg.midY, beside: true as const };
  }

  // Fallback: longest horizontal segment
  let bestH = { a: points[0], b: points[1] ?? points[0], len: 0 };
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a.y !== b.y) continue;
    const len = Math.abs(a.x - b.x);
    if (len > bestH.len) bestH = { a, b, len };
  }
  if (bestH.len > 0) {
    return {
      x: (bestH.a.x + bestH.b.x) / 2 + siblingDx,
      bottomLineY: bestH.a.y - FLOW_LABEL_GAP,
      beside: false as const,
    };
  }
  const mx = (points[0].x + (points[1]?.x ?? points[0].x)) / 2;
  const my = (points[0].y + (points[1]?.y ?? points[0].y)) / 2;
  return { x: mx + FLOW_LABEL_GAP * 2, bottomLineY: my, beside: true as const };
}

interface EdgeRoute {
  d: string;
  points: { x: number; y: number }[];
  isBack: boolean;
  isBypassLane: boolean;
  // Segment anchor info used for hit-detection and drag (standard forward edges only)
  seg?: {
    sy: number;   // source bottom y
    ey: number;   // target top y
    topX: number; // x of the first vertical leg
    botX: number; // x of the last vertical leg
    midY: number; // y of the horizontal middle segment
    // Clamp range for each draggable axis
    midYMin: number; midYMax: number;
    topXMin: number; topXMax: number;
    botXMin: number; botXMax: number;
  };
}

function buildEdgeRoute(
  from: FlowElement, to: FlowElement, allElements: FlowElement[],
  backIdx: number, _fwdIdx: number, _fwdCount: number,
  longFwdIdx: number, _s: FlowSettings,
  bend?: EdgeBend,
): EdgeRoute {
  const fromCX = from.x + from.w / 2;
  const toCX = to.x + to.w / 2;
  void _fwdIdx; void _fwdCount; void _s;
  const canvasMinX = Math.min(...allElements.map((e) => e.x)) - 300;
  const canvasMaxX = Math.max(...allElements.map((e) => e.x + e.w)) + 300;

  // ── Back edge: side-center → bypass lane → side-center (side follows lane) ───
  if (to.rank <= from.rank) {
    const defaultLx = Math.min(...allElements.map((e) => e.x)) - 52 - backIdx * 36;
    const lx = bend?.topX ?? bend?.botX ?? defaultLx;
    const fromSide = sideTowardLane(from, lx);
    const toSide = sideTowardLane(to, lx);
    const start = centerOnSide(from, fromSide);
    const end = centerOnSide(to, toSide);
    const midLaneY = (start.y + end.y) / 2;
    const points = cleanOrthPoints([
      { x: start.x, y: start.y },
      { x: lx, y: start.y },
      { x: lx, y: end.y },
      { x: end.x, y: end.y },
    ]);
    return {
      d: orthPath(points),
      points,
      isBack: true,
      isBypassLane: true,
      seg: {
        sy: start.y, ey: end.y, topX: lx, botX: lx, midY: midLaneY,
        midYMin: Math.min(start.y, end.y) + 8, midYMax: Math.max(start.y, end.y) - 8,
        topXMin: defaultLx - 300, topXMax: Math.max(from.x + from.w, to.x + to.w) + 10,
        botXMin: defaultLx - 300, botXMax: Math.max(from.x + from.w, to.x + to.w) + 10,
      },
    };
  }

  const sy = from.y + from.h;
  const ey = to.y;

  // ── Long-skip: side-center → bypass lane → side-center (side follows lane) ───
  if (to.rank - from.rank > 2) {
    const defaultRx = Math.max(...allElements.map((e) => e.x + e.w)) + 52 + longFwdIdx * 36;
    const rx = bend?.topX ?? bend?.botX ?? defaultRx;
    const fromSide = sideTowardLane(from, rx);
    const toSide = sideTowardLane(to, rx);
    const start = centerOnSide(from, fromSide);
    const end = centerOnSide(to, toSide);
    const midLaneY = (start.y + end.y) / 2;
    const points = cleanOrthPoints([
      { x: start.x, y: start.y },
      { x: rx, y: start.y },
      { x: rx, y: end.y },
      { x: end.x, y: end.y },
    ]);
    return {
      d: orthPath(points),
      points,
      isBack: false,
      isBypassLane: true,
      seg: {
        sy: start.y, ey: end.y, topX: rx, botX: rx, midY: midLaneY,
        midYMin: Math.min(start.y, end.y) + 8, midYMax: Math.max(start.y, end.y) - 8,
        topXMin: Math.min(from.x, to.x) - 300, topXMax: defaultRx + 300,
        botXMin: Math.min(from.x, to.x) - 300, botXMax: defaultRx + 300,
      },
    };
  }

  // ── Standard forward: exit/entry side from bend geometry, always side-center ─
  const vertMin = Math.min(from.y, sy, to.y, ey) + 8;
  const vertMax = Math.max(from.y, sy, to.y, ey) - 8;
  const defaultMidY = Math.round(sy + (ey - sy) / 2);
  const midY = bend?.midY !== undefined ? clamp(bend.midY, vertMin, vertMax) : defaultMidY;
  const topX = bend?.topX !== undefined ? bend.topX : fromCX;
  const botX = bend?.botX !== undefined ? bend.botX : toCX;

  const exitSide = pickSide(from, { x: topX, y: midY }, 'exit');
  const entrySide = pickSide(to, { x: botX, y: midY }, 'entry');
  const start = centerOnSide(from, exitSide);
  const end = centerOnSide(to, entrySide);
  const points = routeBentPathPoints(start, end, topX, botX, midY);

  return {
    d: orthPath(points),
    points,
    isBack: false,
    isBypassLane: false,
    seg: {
      sy: start.y, ey: end.y, topX, botX, midY,
      midYMin: Math.min(start.y, end.y) + 8, midYMax: Math.max(start.y, end.y) - 8,
      topXMin: canvasMinX, topXMax: canvasMaxX,
      botXMin: canvasMinX, botXMax: canvasMaxX,
    },
  };
}

// ─── Export ───────────────────────────────────────────────────────────────────

function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 200);
}

function getSvgPoint(svg: SVGSVGElement, cx: number, cy: number) {
  const pt = svg.createSVGPoint();
  pt.x = cx; pt.y = cy;
  return pt.matrixTransform(svg.getScreenCTM()?.inverse());
}

function buildExportSvg(svg: SVGSVGElement): SVGSVGElement {
  const group = svg.querySelector('.flow-content') as SVGGElement | null;
  const defs  = svg.querySelector('defs')?.cloneNode(true) as SVGDefsElement | null;
  const PAD   = 56;
  let vx = 0, vy = 0, vw = 900, vh = 700;
  if (group) {
    try {
      const b = group.getBBox();
      if (b.width > 0) { vx = Math.floor(b.x - PAD); vy = Math.floor(b.y - PAD); vw = Math.ceil(b.width + PAD * 2); vh = Math.ceil(b.height + PAD * 2); }
    } catch { /* noop */ }
  }
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  el.setAttribute('width', String(vw)); el.setAttribute('height', String(vh));
  el.setAttribute('viewBox', `${vx} ${vy} ${vw} ${vh}`);
  if (defs) el.appendChild(defs);
  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  bg.setAttribute('x', String(vx)); bg.setAttribute('y', String(vy));
  bg.setAttribute('width', String(vw)); bg.setAttribute('height', String(vh));
  bg.setAttribute('fill', '#eef2f7'); el.appendChild(bg);
  if (group) { const c = group.cloneNode(true) as SVGGElement; c.removeAttribute('transform'); el.appendChild(c); }
  return el;
}

function exportFlowSvg(svg: SVGSVGElement) {
  downloadBlob(new Blob([new XMLSerializer().serializeToString(buildExportSvg(svg))], { type: 'image/svg+xml;charset=utf-8' }), 'flowchart.svg');
}

function exportFlowPng(svg: SVGSVGElement) {
  const el = buildExportSvg(svg);
  const w = Number(el.getAttribute('width')), h = Number(el.getAttribute('height'));
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(el)], { type: 'image/svg+xml;charset=utf-8' }));
  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = w * 2; canvas.height = h * 2;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#eef2f7'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(url);
    canvas.toBlob((blob) => { if (blob) downloadBlob(blob, 'flowchart.png'); }, 'image/png');
  };
  img.onerror = () => URL.revokeObjectURL(url);
  img.src = url;
}

// ─── Node SVG component ───────────────────────────────────────────────────────

function FlowNode({
  el, selected, s, stroke, fill, onPointerDown,
}: {
  el: FlowElement; selected: boolean; s: FlowSettings;
  stroke: string; fill: string;
  onPointerDown: (e: PointerEvent<SVGGElement>) => void;
}) {
  const edgeStroke = selected ? '#f4a62a' : stroke;
  const strokeW    = selected ? 3 : 2;
  const cx = el.x + el.w / 2, cy = el.y + el.h / 2;
  const lines = splitLines(el.label);
  const lh = s.fontSize + 7;
  const descFontSize = s.fontSize - 2;
  const descLh = descFontSize + 5;
  const labelH = lines.length * lh;
  const descH  = el.descLines.length > 0 ? el.descLines.length * descLh + 8 : 0;
  const totalH = labelH + descH;
  const ty0 = cy - totalH / 2 + s.fontSize * 0.45;

  const textBlock = (
    <g textAnchor="middle" fontFamily="Inter, Arial, sans-serif" pointerEvents="none">
      {lines.map((line, i) => (
        <text key={i} x={cx} y={ty0 + i * lh}
          fill={stroke} fontSize={s.fontSize} fontWeight="700" dominantBaseline="middle">{line}</text>
      ))}
      {el.descLines.map((dline, i) => (
        <text key={`d${i}`} x={cx} y={ty0 + labelH + 6 + i * descLh}
          fill={stroke} fontSize={descFontSize} fontWeight="400"
          dominantBaseline="middle" opacity={0.65}>{dline}</text>
      ))}
    </g>
  );

  const g = { onPointerDown, className: 'c4-node' };

  if (el.type === 'connector') {
    const r = el.w / 2 - 1;
    return (
      <g {...g}>
        <circle cx={cx} cy={cy} r={r} fill={fill} stroke={edgeStroke} strokeWidth={strokeW} />
        <text x={cx} y={cy} textAnchor="middle" dominantBaseline="middle"
          fill={stroke} fontSize={Math.min(s.fontSize, 13)} fontWeight="700"
          fontFamily="Inter, Arial, sans-serif" pointerEvents="none">{lines[0] ?? ''}</text>
      </g>
    );
  }
  if (el.type === 'start' || el.type === 'end') {
    return (
      <g {...g}>
        <rect x={el.x} y={el.y} width={el.w} height={el.h} rx={el.h / 2} fill={fill} stroke={edgeStroke} strokeWidth={strokeW} />
        {textBlock}
      </g>
    );
  }
  if (el.type === 'decision') {
    const pts = [`${cx},${el.y}`, `${el.x + el.w},${cy}`, `${cx},${el.y + el.h}`, `${el.x},${cy}`].join(' ');
    return (
      <g {...g}>
        <polygon points={pts} fill={fill} stroke={edgeStroke} strokeWidth={strokeW} />
        {textBlock}
      </g>
    );
  }
  if (el.type === 'io') {
    const sk = Math.min(24, el.h * 0.22);
    const pts = [`${el.x + sk},${el.y}`, `${el.x + el.w},${el.y}`, `${el.x + el.w - sk},${el.y + el.h}`, `${el.x},${el.y + el.h}`].join(' ');
    return (
      <g {...g}>
        <polygon points={pts} fill={fill} stroke={edgeStroke} strokeWidth={strokeW} />
        {textBlock}
      </g>
    );
  }
  if (el.type === 'subprocess') {
    const mk = 14;
    return (
      <g {...g}>
        <rect x={el.x} y={el.y} width={el.w} height={el.h} rx={4} fill={fill} stroke={edgeStroke} strokeWidth={strokeW} />
        <line x1={el.x + mk} y1={el.y + 2} x2={el.x + mk} y2={el.y + el.h - 2} stroke={edgeStroke} strokeWidth={1} opacity={0.4} />
        <line x1={el.x + el.w - mk} y1={el.y + 2} x2={el.x + el.w - mk} y2={el.y + el.h - 2} stroke={edgeStroke} strokeWidth={1} opacity={0.4} />
        {textBlock}
      </g>
    );
  }
  return (
    <g {...g}>
      <rect x={el.x} y={el.y} width={el.w} height={el.h} rx={6} fill={fill} stroke={edgeStroke} strokeWidth={strokeW} />
      {textBlock}
    </g>
  );
}

// ─── Edge SVG component ───────────────────────────────────────────────────────

// Determine which segment of the path was hit and what drag type to start.
// Returns 'midY', 'topX', or 'botX' (or null for back/bypass edges).
function detectSegmentHit(
  cx: number, cy: number,
  seg: EdgeRoute['seg'],
  threshold = 10,
): 'midY' | 'topX' | 'botX' | null {
  if (!seg) return null;
  const { sy, ey, topX, botX, midY } = seg;

  // Horizontal middle segment: y ≈ midY, x between topX and botX
  const inHorizX = cx >= Math.min(topX, botX) - threshold && cx <= Math.max(topX, botX) + threshold;
  if (inHorizX && Math.abs(cy - midY) < threshold) return 'midY';

  // First vertical: x ≈ topX, y between sy and midY
  const inTopVertY = cy >= Math.min(sy, midY) - threshold && cy <= Math.max(sy, midY) + threshold;
  if (inTopVertY && Math.abs(cx - topX) < threshold) return 'topX';

  // Last vertical: x ≈ botX, y between midY and ey
  const inBotVertY = cy >= Math.min(midY, ey) - threshold && cy <= Math.max(midY, ey) + threshold;
  if (inBotVertY && Math.abs(cx - botX) < threshold) return 'botX';

  return null;
}

function FlowEdge({
  edge, from, to, allElements, backIdx, fwdIdx, fwdCount, longFwdIdx,
  bend, vt, labelOffset, selected, s, edgeColor, onSelect, onStartEdgeDrag, onStartLabelDrag,
}: {
  edge: FlowEdge; from: FlowElement; to: FlowElement;
  allElements: FlowElement[]; backIdx: number; fwdIdx: number; fwdCount: number; longFwdIdx: number;
  bend?: EdgeBend;
  vt: ViewTransform;
  labelOffset?: { dx: number; dy: number };
  selected: boolean; s: FlowSettings; edgeColor: string;
  onSelect: () => void;
  onStartEdgeDrag: (segType: 'midY' | 'topX' | 'botX', startValue: number, clientX: number, clientY: number) => void;
  onStartLabelDrag: (clientX: number, clientY: number) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const route      = buildEdgeRoute(from, to, allElements, backIdx, fwdIdx, fwdCount, longFwdIdx, s, bend);
  const active     = selected || hovered;
  const stroke     = selected ? '#f4a62a' : hovered ? '#888' : edgeColor;
  const arrowId    = selected ? 'flow-arrow-sel' : 'flow-arrow';
  const labelColor = selected ? '#c07000' : edgeColor;
  const labelLines = splitLines(edge.label ?? '');
  const autoLabel  = labelLines.length > 0
    ? resolveFlowLabelPosition(fwdIdx, fwdCount, route.isBack, route.isBypassLane, route.seg, route.points)
    : null;
  const lineH = s.labelSize + 4;
  const labelX = (autoLabel?.x ?? 0) + (labelOffset?.dx ?? 0);
  const bottomLineY = (autoLabel?.bottomLineY ?? 0) + (labelOffset?.dy ?? 0);

  return (
    <g className="c4-relation"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={onSelect}
    >
      {/* Visible path */}
      <path d={route.d} fill="none" stroke={stroke} strokeWidth={s.arrowStroke}
        strokeDasharray={route.isBack ? '5 3' : undefined}
        markerEnd={`url(#${arrowId})`} />
      {/* Wide invisible hit area — grab cursor + drag on any segment */}
      <path d={route.d} fill="none" stroke="transparent" strokeWidth={16}
        style={{ cursor: 'grab' }}
        onMouseDown={(e) => {
          if (e.button !== 0) return;
          const seg = route.seg;
          // Determine drag axis: for bypass edges (topX===botX) always drag horizontally
          let segType: 'midY' | 'topX' | 'botX' = 'midY';
          let startValue: number;
          if (seg) {
            const isBypass = Math.abs(seg.topX - seg.botX) < 2;
            if (isBypass) {
              // Back/long-skip: drag the entire bypass lane left/right
              segType = 'topX';
              startValue = seg.topX;
            } else {
              // Standard forward: detect which segment
              const svgEl = e.currentTarget.ownerSVGElement;
              if (svgEl) {
                const pt = getSvgPoint(svgEl, e.clientX, e.clientY);
                const contentX = (pt.x - vt.x) / vt.scale;
                const contentY = (pt.y - vt.y) / vt.scale;
                segType = detectSegmentHit(contentX, contentY, seg, 12 / vt.scale) ?? 'midY';
              }
              startValue = segType === 'midY' ? seg.midY : segType === 'topX' ? seg.topX : seg.botX;
            }
          } else {
            return; // no seg = not draggable
          }
          // stopPropagation on mousedown prevents SVG's onMouseDown (pan) from firing
          e.stopPropagation();
          e.preventDefault();
          onStartEdgeDrag(segType, startValue, e.clientX, e.clientY);
        }}
      />
      {labelLines.length > 0 && autoLabel && (
        <g
          fontFamily="Inter, Arial, sans-serif"
          style={{ cursor: 'grab' }}
          onMouseDown={(e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            e.preventDefault();
            onStartLabelDrag(e.clientX, e.clientY);
          }}
        >
          {labelLines.map((line, li) => (
            <text key={li}
              x={labelX}
              y={bottomLineY - (labelLines.length - 1 - li) * lineH}
              textAnchor="middle"
              dominantBaseline="alphabetic"
              fill={labelColor} fontSize={s.labelSize} fontWeight="600"
              pointerEvents="stroke">{line}</text>
          ))}
        </g>
      )}
      {/* Segment dots — visible on hover or when selected */}
      {active && route.seg && (() => {
        const { topX, botX, midY, sy, ey } = route.seg;
        const dotFill = selected ? '#f4a62a' : '#666';
        const isBypass = Math.abs(topX - botX) < 2; // back / long-skip
        if (isBypass) {
          // Single dot at midpoint of the bypass vertical lane
          return (
            <g pointerEvents="none">
              <circle cx={topX} cy={midY} r={5} fill={dotFill} stroke="#fff" strokeWidth={2} />
            </g>
          );
        }
        return (
          <g pointerEvents="none">
            <circle cx={(topX + botX) / 2} cy={midY}          r={5} fill={dotFill} stroke="#fff" strokeWidth={2} />
            <circle cx={topX}              cy={(sy + midY) / 2} r={5} fill={dotFill} stroke="#fff" strokeWidth={2} />
            <circle cx={botX}              cy={(midY + ey) / 2} r={5} fill={dotFill} stroke="#fff" strokeWidth={2} />
          </g>
        );
      })()}
    </g>
  );
}

// ─── Diagram SVG ──────────────────────────────────────────────────────────────

interface DiagramProps {
  doc: FlowDocument; s: FlowSettings; elements: FlowElement[];
  selectedNodeId: string; selectedEdgeKey: string;
  svgRef: React.RefObject<SVGSVGElement | null>;
  vt: ViewTransform;
  typeColors: FlowNodeScheme; elementColors: ElementColors; edgeColor: string;
  edgeBends: EdgeBends;
  edgeLabelOffsets: EdgeLabelOffsets;
  onSelectNode: (id: string) => void; onSelectEdge: (key: string) => void;
  onMoveNode: (id: string, x: number, y: number) => void;
  onSetEdgeBend: (key: string, field: keyof EdgeBend, value: number) => void;
  onStartLabelDrag: (key: string, clientX: number, clientY: number) => void;
  onBeginPan: (e: ReactMouseEvent<SVGSVGElement>) => void;
}

function FlowDiagram(props: DiagramProps) {
  const {
    doc, s, elements, selectedNodeId, selectedEdgeKey, svgRef, vt,
    typeColors, elementColors, edgeColor, edgeBends, edgeLabelOffsets,
    onSelectNode, onSelectEdge, onMoveNode, onSetEdgeBend, onStartLabelDrag, onBeginPan,
  } = props;

  const elemMap = useMemo(() => new Map(elements.map((el) => [el.id, el])), [elements]);

  const getNodeColors = useCallback((el: FlowElement): FlowNodeColors =>
    elementColors[el.id] ?? typeColors[el.type], [elementColors, typeColors]);

  const dragRef = useRef<{ id: string; dx: number; dy: number } | null>(null);

  // Index back-edges for staggered side routing
  const backIdxMap = useMemo(() => {
    const m = new Map<string, number>(); let cnt = 0;
    doc.edges.forEach((e, i) => {
      const f = elemMap.get(e.from), t = elemMap.get(e.to);
      if (f && t && t.rank <= f.rank) m.set(`${i}:${e.from}=>${e.to}`, cnt++);
    });
    return m;
  }, [doc.edges, elemMap]);

  // For each forward edge, compute its index among sibling forward edges from the same source,
  // sorted left-to-right by target x — enables clean fan-out bus routing.
  const fwdRoutingMap = useMemo(() => {
    const perSource = new Map<string, Array<{ key: string; toCX: number }>>();
    doc.edges.forEach((e, i) => {
      const f = elemMap.get(e.from), t = elemMap.get(e.to);
      if (!f || !t || e.from === e.to || t.rank <= f.rank) return;
      const key = `${i}:${e.from}=>${e.to}`;
      if (!perSource.has(e.from)) perSource.set(e.from, []);
      perSource.get(e.from)!.push({ key, toCX: t.x + t.w / 2 });
    });
    const result = new Map<string, { idx: number; count: number }>();
    perSource.forEach((arr) => {
      arr.sort((a, b) => a.toCX - b.toCX);
      arr.forEach((item, idx) => result.set(item.key, { idx, count: arr.length }));
    });
    return result;
  }, [doc.edges, elemMap]);

  // Long-skip forward edges (rank diff > 2) are routed along the right bypass lane.
  const longFwdIdxMap = useMemo(() => {
    const m = new Map<string, number>(); let cnt = 0;
    doc.edges.forEach((e, i) => {
      const f = elemMap.get(e.from), t = elemMap.get(e.to);
      if (f && t && t.rank - f.rank > 2) m.set(`${i}:${e.from}=>${e.to}`, cnt++);
    });
    return m;
  }, [doc.edges, elemMap]);

  // Node drag — pointer events on SVG
  const handleSvgPointerMove = useCallback((e: PointerEvent<SVGSVGElement>) => {
    if (!dragRef.current || !svgRef.current) return;
    const pt = getSvgPoint(svgRef.current, e.clientX, e.clientY);
    const x = (pt.x - vt.x) / vt.scale - dragRef.current.dx;
    const y = (pt.y - vt.y) / vt.scale - dragRef.current.dy;
    onMoveNode(dragRef.current.id, x, y);
  }, [svgRef, vt, onMoveNode]);

  const handleSvgPointerUp = useCallback(() => {
    dragRef.current = null;
  }, []);

  // Inject marker color dynamically
  const arrowFill    = edgeColor;
  const arrowFillSel = '#f4a62a';

  return (
    <svg ref={svgRef} className="c4-svg" role="img" aria-label={doc.title}
      onMouseDown={onBeginPan} onPointerMove={handleSvgPointerMove}
      onPointerUp={handleSvgPointerUp} onPointerLeave={handleSvgPointerUp}>
      <defs>
        <marker id="flow-arrow" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto" markerUnits="strokeWidth">
          <path d="M 0 1 L 8 4.5 L 0 8 z" fill={arrowFill} />
        </marker>
        <marker id="flow-arrow-sel" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto" markerUnits="strokeWidth">
          <path d="M 0 1 L 8 4.5 L 0 8 z" fill={arrowFillSel} />
        </marker>
        <pattern id="flow-grid" width="28" height="28" patternUnits="userSpaceOnUse">
          <path d="M 28 0 L 0 0 0 28" fill="none" stroke="#c8d8ec" strokeWidth="0.4" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="#eef2f7" />
      <rect width="100%" height="100%" fill="url(#flow-grid)" />

      <g className="flow-content" transform={`translate(${vt.x},${vt.y}) scale(${vt.scale})`}>
        <text x={80} y={34} fontSize={22} fontWeight="900" fill="#1a2a3a" fontFamily="Inter, Arial, sans-serif">{doc.title}</text>
        {doc.description && (
          <text x={80} y={56} fontSize={13} fill="#5a7090" fontFamily="Inter, Arial, sans-serif">{doc.description}</text>
        )}

        {doc.edges.map((edge, i) => {
          const f = elemMap.get(edge.from), t = elemMap.get(edge.to);
          if (!f || !t || edge.from === edge.to) return null;
          const key = `${i}:${edge.from}=>${edge.to}`;
          const fwd = fwdRoutingMap.get(key) ?? { idx: 0, count: 1 };
          return (
            <FlowEdge key={key} edge={edge} from={f} to={t}
              allElements={elements} backIdx={backIdxMap.get(key) ?? 0}
              fwdIdx={fwd.idx} fwdCount={fwd.count}
              longFwdIdx={longFwdIdxMap.get(key) ?? 0}
              bend={edgeBends[key]} vt={vt}
              labelOffset={edgeLabelOffsets[key]}
              selected={selectedEdgeKey === key} s={s} edgeColor={edgeColor}
              onSelect={() => onSelectEdge(key)}
              onStartLabelDrag={(clientX, clientY) => onStartLabelDrag(key, clientX, clientY)}
              onStartEdgeDrag={(segType, startValue, clientX, clientY) => {
                onSelectEdge(key);
                const scale = vt.scale;
                const field = segType;
                const startClientX = clientX;
                const startClientY = clientY;
                const onMove = (ev: MouseEvent) => {
                  const delta = field === 'midY'
                    ? ev.clientY - startClientY
                    : ev.clientX - startClientX;
                  const newVal = startValue + delta / scale;
                  onSetEdgeBend(key, field, newVal);
                  // For bypass lanes (topX drag), keep botX in sync so the whole lane moves
                  if (field === 'topX') onSetEdgeBend(key, 'botX', newVal);
                };
                const onUp = () => {
                  window.removeEventListener('mousemove', onMove);
                  window.removeEventListener('mouseup', onUp);
                };
                window.addEventListener('mousemove', onMove);
                window.addEventListener('mouseup', onUp);
              }}
            />
          );
        })}

        {elements.map((el) => {
          const colors = getNodeColors(el);
          return (
            <FlowNode key={el.id} el={el} selected={selectedNodeId === el.id}
              s={s} stroke={colors.stroke} fill={colors.fill}
              onPointerDown={(e) => {
                if (!svgRef.current) return;
                e.preventDefault(); e.stopPropagation();
                const pt = getSvgPoint(svgRef.current, e.clientX, e.clientY);
                dragRef.current = { id: el.id, dx: (pt.x - vt.x) / vt.scale - el.x, dy: (pt.y - vt.y) / vt.scale - el.y };
                onSelectNode(el.id);
                e.currentTarget.ownerSVGElement?.setPointerCapture(e.pointerId);
              }} />
          );
        })}
      </g>
    </svg>
  );
}

// ─── Color swatch input ───────────────────────────────────────────────────────

function Swatch({ value, onChange, title }: { value: string; onChange: (v: string) => void; title?: string }) {
  return (
    <div className="flow-swatch" style={{ background: value }} title={title}>
      <input type="color" value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

// ─── Instruction modal ────────────────────────────────────────────────────────

function InstructionModal({ onClose }: { onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="c4-modal-overlay" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="c4-modal" style={{ maxWidth: 660 }} onClick={(e) => e.stopPropagation()}>
        <div className="c4-modal-header">
          <span className="c4-modal-title">Генератор блок-схем — инструкция</span>
          <button className="c4-modal-close" onClick={onClose} aria-label="Закрыть">✕</button>
        </div>
        <div className="c4-modal-body">

          <div className="c4-instr-section">
            <div className="c4-instr-title">Быстрый старт</div>
            <ol className="c4-instr-list">
              <li>Сгенерируйте JSON через ИИ (промт ниже) или напишите вручную.</li>
              <li>Вставьте JSON в поле слева — схема строится автоматически.</li>
              <li>Узлы можно перетаскивать; «Авторазметка» сбрасывает позиции.</li>
              <li>Стрелки редактируются перетаскиванием сегментов; подписи стрелок — отдельным перетаскиванием (авто-позиция не накладывается на линию).</li>
              <li>Цвета — правая панель: пресеты, по типам, для выделенного элемента.</li>
              <li>Отступы между узлами регулируются слайдерами в правой панели.</li>
            </ol>
          </div>

          <div className="c4-instr-section">
            <div className="c4-instr-title">Структура JSON</div>
            <table className="c4-instr-table">
              <thead><tr><th>Поле</th><th>Тип</th><th>Описание</th></tr></thead>
              <tbody>
                <tr><td><code>title</code></td><td><code>string</code></td><td>Заголовок схемы</td></tr>
                <tr><td><code>nodes[].id</code></td><td><code>string</code></td><td>Уникальный ID, без пробелов</td></tr>
                <tr><td><code>nodes[].type</code></td><td><code>string</code></td><td><code>start</code> · <code>end</code> · <code>process</code> · <code>decision</code> · <code>io</code> · <code>subprocess</code> · <code>connector</code></td></tr>
                <tr><td><code>nodes[].label</code></td><td><code>string</code></td><td>Текст узла; <code>\n</code> = перенос строки</td></tr>
                <tr><td><code>edges[].from</code> / <code>to</code></td><td><code>string</code></td><td>ID источника и цели</td></tr>
                <tr><td><code>edges[].label</code></td><td><code>string?</code></td><td>Подпись стрелки («Да» / «Нет»)</td></tr>
              </tbody>
            </table>
          </div>

          <div className="c4-instr-section">
            <div className="c4-instr-title">Правила</div>
            <ul className="c4-instr-list">
              <li><strong>start</strong> — нет входящих рёбер; <strong>end</strong> — нет исходящих.</li>
              <li><strong>decision</strong> — ровно 2 исходящих ребра с метками «Да» и «Нет».</li>
              <li>Граф должен быть <strong>DAG</strong> (без циклов). Циклы допустимы как back-edge, но разметка сложнее.</li>
              <li>Короткие метки узлов — схема остаётся читаемой.</li>
            </ul>
          </div>

          <div className="c4-instr-section">
            <div className="c4-instr-title">Нотация блок-схем</div>
            <ul className="c4-instr-list">
              <li><strong>start</strong> — терминатор начала алгоритма. Обычно один, с одним исходящим ребром.</li>
              <li><strong>end</strong> — терминатор завершения. Может быть несколько концов для разных исходов.</li>
              <li><strong>process</strong> — прямоугольник действия: вычислить, сохранить, вызвать функцию, обновить состояние.</li>
              <li><strong>decision</strong> — ромб условия. Формулируй как вопрос или проверку; исходящие стрелки подписывай «Да» и «Нет».</li>
              <li><strong>io</strong> — ввод/вывод: получить данные, показать результат, прочитать файл, вывести сообщение.</li>
              <li><strong>subprocess</strong> — предопределённый процесс или вызов отдельной процедуры, которую не раскрываем внутри этой схемы.</li>
              <li><strong>connector</strong> — соединитель для перехода между частями большой схемы, когда длинная стрелка ухудшает читаемость.</li>
              <li><strong>Стрелка</strong> показывает порядок выполнения. У decision каждая ветка должна быть однозначной.</li>
              <li><strong>Цикл</strong> строится через decision и обратную стрелку: проверка условия → тело цикла → возврат к проверке.</li>
              <li><strong>Читаемость</strong>: один блок — одно действие; не смешивай в одном process несколько разных решений.</li>
            </ul>
          </div>

          <div className="c4-instr-section">
            <div className="c4-instr-title">Промт для ИИ</div>
            <div className="c4-prompt-wrap">
              <pre className="c4-prompt-box">{AI_PROMPT}</pre>
              <button className="c4-copy-btn" onClick={() => {
                navigator.clipboard.writeText(AI_PROMPT).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); });
              }}>{copied ? '✓ Скопировано' : 'Скопировать'}</button>
            </div>
          </div>

        </div>
      </div>
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

const TYPE_LABELS: Record<FlowNodeType, string> = {
  start: 'start', end: 'end', process: 'process',
  decision: 'decision', io: 'io', subprocess: 'subprocess', connector: 'connector',
};

export default function FlowchartPage() {
  const [jsonText,          setJsonText]          = useState(SAMPLE_JSON);
  const [settings,          setSettings]          = useState<FlowSettings>(DEFAULT_SETTINGS);
  const [posOverrides,  setPosOverrides]  = useState<PositionOverrides>({});
  const [edgeBends,         setEdgeBends]         = useState<EdgeBends>({});
  const [edgeLabelOffsets,  setEdgeLabelOffsets]  = useState<EdgeLabelOffsets>({});
  const [selectedNodeId,  setSelectedNodeId]  = useState('');
  const [selectedEdgeKey, setSelectedEdgeKey] = useState('');
  const [vt,              setVt]              = useState<ViewTransform>({ x: 40, y: 20, scale: 1 });
  const [panDrag,         setPanDrag]         = useState<{ mx0: number; my0: number; px0: number; py0: number } | null>(null);
  const [showInstr,       setShowInstr]       = useState(false);
  const [leftOpen,        setLeftOpen]        = useState(true);
  const [rightOpen,       setRightOpen]       = useState(true);
  const [leftWidth,       setLeftWidth]       = useState(360);
  const [rightWidth,      setRightWidth]      = useState(340);
  const [sidebarResize,   setSidebarResize]   = useState<SidebarResize | null>(null);

  // Color scheme state
  const [activePresetId,  setActivePresetId]  = useState(DEFAULT_PRESET.id);
  const [typeColors,      setTypeColors]      = useState<FlowNodeScheme>(DEFAULT_PRESET.nodes);
  const [edgeColor,       setEdgeColor]       = useState(DEFAULT_PRESET.edgeColor);
  const [elementColors,   setElementColors]   = useState<ElementColors>({});

  const svgRef    = useRef<SVGSVGElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);

  const parsed = useMemo(() => {
    try {
      const v = JSON.parse(jsonText);
      if (!isFlowDoc(v)) return { doc: null, error: 'Нужны поля: title, nodes, edges.' };
      return { doc: v as FlowDocument, error: '' };
    } catch (e) { return { doc: null, error: e instanceof Error ? e.message : 'Некорректный JSON.' }; }
  }, [jsonText]);

  const elements = useMemo(
    () => parsed.doc ? computeLayout(parsed.doc, settings, posOverrides) : [],
    [parsed.doc, settings, posOverrides]
  );

  // Wheel zoom
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const handler = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
      setVt((prev) => {
        const next = Math.max(0.1, Math.min(8, prev.scale * factor));
        return { scale: next, x: mx - (mx - prev.x) * (next / prev.scale), y: my - (my - prev.y) * (next / prev.scale) };
      });
    };
    el.addEventListener('wheel', handler, { passive: false });
    return () => el.removeEventListener('wheel', handler);
  }, []);

  const handleBeginPan = useCallback((e: ReactMouseEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const target = e.target as Element | null;
    if (target?.closest?.('.c4-node, .c4-relation')) return;
    setSelectedNodeId('');
    setSelectedEdgeKey('');
    setPanDrag({ mx0: e.clientX, my0: e.clientY, px0: vt.x, py0: vt.y });
  }, [vt.x, vt.y]);

  useEffect(() => {
    const onMove = (e: MouseEvent) => { if (!panDrag) return; setVt((p) => ({ ...p, x: panDrag.px0 + e.clientX - panDrag.mx0, y: panDrag.py0 + e.clientY - panDrag.my0 })); };
    const onUp   = () => setPanDrag(null);
    window.addEventListener('mousemove', onMove); window.addEventListener('mouseup', onUp);
    return () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
  }, [panDrag]);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!sidebarResize) return;
      const delta = e.clientX - sidebarResize.mx0;
      if (sidebarResize.side === 'left')  setLeftWidth(Math.max(280, Math.min(580, sidebarResize.width0 + delta)));
      else                                setRightWidth(Math.max(260, Math.min(520, sidebarResize.width0 - delta)));
    };
    const onUp = () => setSidebarResize(null);
    window.addEventListener('mousemove', onMove); window.addEventListener('mouseup', onUp);
    return () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
  }, [sidebarResize]);

  function fitToScreen() {
    if (!canvasRef.current || !elements.length) return;
    const pad = 60;
    const allX = elements.flatMap((el) => [el.x, el.x + el.w]);
    const allY = elements.flatMap((el) => [el.y - 60, el.y + el.h]);
    const minX = Math.min(...allX) - pad, minY = Math.min(...allY) - pad;
    const maxX = Math.max(...allX) + pad, maxY = Math.max(...allY) + pad;
    const rect = canvasRef.current.getBoundingClientRect();
    const scale = Math.min(0.98, rect.width / (maxX - minX), rect.height / (maxY - minY));
    setVt({ scale, x: (rect.width - (maxX - minX) * scale) / 2 - minX * scale, y: (rect.height - (maxY - minY) * scale) / 2 - minY * scale });
  }

  function applyPreset(preset: FlowColorScheme) {
    setActivePresetId(preset.id);
    setTypeColors(preset.nodes);
    setEdgeColor(preset.edgeColor);
  }

  function updateTypeColor(type: FlowNodeType, key: 'stroke' | 'fill', value: string) {
    setActivePresetId('');
    setTypeColors((prev) => ({ ...prev, [type]: { ...prev[type], [key]: value } }));
  }

  function updateElementColor(nodeId: string, key: 'stroke' | 'fill', value: string) {
    setElementColors((prev) => ({
      ...prev,
      [nodeId]: { ...(prev[nodeId] ?? typeColors[selectedNodeType!]), [key]: value },
    }));
  }

  function clearElementColor(nodeId: string) {
    setElementColors((prev) => { const next = { ...prev }; delete next[nodeId]; return next; });
  }

  const selectedNode     = elements.find((el) => el.id === selectedNodeId) ?? null;
  const selectedNodeType = selectedNode?.type ?? null;
  const selectedElemOverride = selectedNodeId ? (elementColors[selectedNodeId] ?? null) : null;
  const effectiveSelectedColors = selectedNodeId
    ? (elementColors[selectedNodeId] ?? (selectedNodeType ? typeColors[selectedNodeType] : null))
    : null;

  const mutateNode = (patch: Partial<FlowNodeInput>) => {
    if (!parsed.doc || !selectedNodeId) return;
    const next = JSON.parse(JSON.stringify(parsed.doc)) as FlowDocument;
    const node = next.nodes.find((n) => n.id === selectedNodeId);
    if (node) Object.assign(node, patch);
    setJsonText(JSON.stringify(next, null, 2));
  };

  const setSetting = <K extends keyof FlowSettings>(key: K, val: FlowSettings[K]) =>
    setSettings((prev) => ({ ...prev, [key]: val }));

  return (
    <div className="c4-workspace">
      {showInstr && <InstructionModal onClose={() => setShowInstr(false)} />}

      {/* ── Left sidebar ── */}
      {leftOpen ? (
        <aside className="c4-sidebar" style={{ width: leftWidth }}>
          <div className="c4-resize-handle c4-resize-handle-left"
            onMouseDown={(e) => { e.preventDefault(); setSidebarResize({ side: 'left', mx0: e.clientX, width0: leftWidth }); }}
            title="Потяните для изменения ширины" />
          <div className="sidebar-header">
            <div className="app-logo app-logo-c4">
              <svg width="22" height="22" viewBox="0 0 22 22" fill="none">
                <rect x="7" y="2" width="8" height="5" rx="2.5" stroke="#2b5797" strokeWidth="1.6" fill="none" />
                <polygon points="11,9 17,17 5,17" stroke="#7b5a00" strokeWidth="1.5" fill="none" />
                <rect x="7" y="19" width="8" height="1.5" rx="0.75" fill="#b03030" />
              </svg>
            </div>
            <h1 className="app-title">Блок-схема</h1>
            <button type="button" className="btn btn-secondary c4-instr-btn" onClick={() => setShowInstr(true)} title="Инструкция">?</button>
            <button type="button" className="sidebar-toggle-btn" onClick={() => setLeftOpen(false)} title="Скрыть">×</button>
          </div>

          <div className="sidebar-body c4-editor-body">
            <label className="field-label">algorithm.json</label>
            <textarea className="schema-input c4-json-input" value={jsonText}
              onChange={(e) => setJsonText(e.target.value)} spellCheck={false}
              placeholder="Вставьте JSON, сгенерированный ИИ..." />
            <div className={`schema-status${parsed.error ? ' schema-status--error' : ''}`}>
              {parsed.error || `${elements.length} узлов · ${parsed.doc?.edges.length ?? 0} стрелок`}
            </div>

            <div className="btn-row">
              <button type="button" className="btn btn-secondary" onClick={() => setJsonText(SAMPLE_JSON)}>Пример</button>
              <button type="button" className="btn btn-secondary" onClick={() => { setPosOverrides({}); setEdgeBends({}); setEdgeLabelOffsets({}); }}>Авторазметка</button>
              <button type="button" className="btn btn-secondary" onClick={fitToScreen}>Вписать</button>
            </div>

            <div className="c4-panel">
              <div className="control-header"><span className="control-label">Экспорт</span></div>
              <div className="btn-row">
                <button type="button" className="btn btn-primary" onClick={() => svgRef.current && exportFlowSvg(svgRef.current)}>SVG</button>
                <button type="button" className="btn btn-primary" onClick={() => svgRef.current && exportFlowPng(svgRef.current)}>PNG</button>
              </div>
            </div>

            <div className="c4-json-guide">
              <strong>JSON для ИИ</strong>
              <p>Без координат и цветов. Только <code>title</code>, <code>nodes</code> и <code>edges</code>. Цвета настраиваются в правой панели.</p>
            </div>
          </div>
        </aside>
      ) : (
        <button type="button" className="c4-rail-toggle" onClick={() => setLeftOpen(true)}>JSON</button>
      )}

      {/* ── Canvas ── */}
      <main ref={canvasRef} className="c4-canvas-wrap" style={{ cursor: panDrag ? 'grabbing' : 'default' }}>
        {parsed.doc ? (
          <div className="c4-stage">
            <FlowDiagram
              doc={parsed.doc} s={settings} elements={elements}
              selectedNodeId={selectedNodeId} selectedEdgeKey={selectedEdgeKey}
              svgRef={svgRef} vt={vt}
              typeColors={typeColors} elementColors={elementColors} edgeColor={edgeColor}
              edgeBends={edgeBends}
              edgeLabelOffsets={edgeLabelOffsets}
              onSelectNode={setSelectedNodeId} onSelectEdge={setSelectedEdgeKey}
              onMoveNode={(id, x, y) => setPosOverrides((p) => ({ ...p, [id]: { x: Math.round(x), y: Math.round(y) } }))}
              onSetEdgeBend={(key, field, val) => setEdgeBends((p) => ({ ...p, [key]: { ...p[key], [field]: Math.round(val) } }))}
              onStartLabelDrag={(key, clientX, clientY) => {
                setSelectedEdgeKey(key);
                const cur = edgeLabelOffsets[key] ?? { dx: 0, dy: 0 };
                const scale = vt.scale;
                const onMove = (ev: MouseEvent) => {
                  setEdgeLabelOffsets((p) => ({
                    ...p,
                    [key]: {
                      dx: Math.round(cur.dx + (ev.clientX - clientX) / scale),
                      dy: Math.round(cur.dy + (ev.clientY - clientY) / scale),
                    },
                  }));
                };
                const onUp = () => {
                  window.removeEventListener('mousemove', onMove);
                  window.removeEventListener('mouseup', onUp);
                };
                window.addEventListener('mousemove', onMove);
                window.addEventListener('mouseup', onUp);
              }}
              onBeginPan={handleBeginPan} />
          </div>
        ) : (
          <div className="canvas-empty-overlay" role="status" aria-live="polite">
            <div className="empty-state">
              <svg width="52" height="52" viewBox="0 0 52 52" fill="none" opacity="0.35">
                <rect x="15" y="4" width="22" height="11" rx="5.5" stroke="#2b5797" strokeWidth="2.2" fill="none" />
                <polygon points="26,19 40,36 12,36" stroke="#7b5a00" strokeWidth="2" fill="none" />
                <rect x="15" y="42" width="22" height="7" rx="3.5" stroke="#b03030" strokeWidth="2" fill="none" />
                <line x1="26" y1="15" x2="26" y2="19" stroke="#4a6a8a" strokeWidth="1.8" />
                <line x1="26" y1="36" x2="26" y2="42" stroke="#4a6a8a" strokeWidth="1.8" />
              </svg>
              <p>Введите JSON схемы алгоритма<br />для отображения блок-схемы</p>
            </div>
          </div>
        )}
        <div className="c4-zoom-indicator">{Math.round(vt.scale * 100)}%</div>
      </main>

      {/* ── Right sidebar ── */}
      {rightOpen ? (
        <aside className="c4-sidebar c4-sidebar-right" style={{ width: rightWidth }}>
          <div className="c4-resize-handle c4-resize-handle-right"
            onMouseDown={(e) => { e.preventDefault(); setSidebarResize({ side: 'right', mx0: e.clientX, width0: rightWidth }); }}
            title="Потяните для изменения ширины" />
          <div className="sidebar-header">
            <h1 className="app-title">Настройки</h1>
            <button type="button" className="sidebar-toggle-btn" onClick={() => setRightOpen(false)} title="Скрыть">×</button>
          </div>

          <div className="sidebar-body c4-editor-body">

            {/* ── Color presets ── */}
            <div className="c4-panel">
              <div className="control-header"><span className="control-label">Цветовая схема</span></div>
              <div className="theme-preset-row">
                {PRESETS.map((p) => (
                  <button key={p.id} type="button"
                    className={`theme-preset-chip${activePresetId === p.id ? ' theme-preset-chip--active' : ''}`}
                    onClick={() => applyPreset(p)}>
                    {p.label}
                  </button>
                ))}
              </div>

              {/* Per-type colors */}
              <div className="flow-color-header">
                <span>Тип</span><span>Обводка</span><span>Заливка</span>
              </div>
              {NODE_TYPES.map((type) => (
                <div key={type} className="flow-type-row">
                  <span className="flow-type-name">{TYPE_LABELS[type]}</span>
                  <Swatch value={typeColors[type].stroke} title="Цвет обводки"
                    onChange={(v) => updateTypeColor(type, 'stroke', v)} />
                  <Swatch value={typeColors[type].fill} title="Цвет заливки"
                    onChange={(v) => updateTypeColor(type, 'fill', v)} />
                </div>
              ))}

              {/* Edge color */}
              <div className="flow-type-row" style={{ marginTop: 4 }}>
                <span className="flow-type-name">стрелки</span>
                <Swatch value={edgeColor} title="Цвет стрелок"
                  onChange={(v) => { setActivePresetId(''); setEdgeColor(v); }} />
                <span />
              </div>
            </div>

            {/* ── Layout spacing ── */}
            <div className="c4-panel">
              <div className="control-header"><span className="control-label">Отступы между элементами</span></div>
              <label className="mini-field">
                <span className="mini-label">По горизонтали ({settings.gapX}px)</span>
                <input type="range" min={20} max={240} step={4} value={settings.gapX}
                  onChange={(e) => { setSetting('gapX', Number(e.target.value)); setPosOverrides({}); }}
                  style={{ width: '100%' }} />
              </label>
              <label className="mini-field">
                <span className="mini-label">По вертикали ({settings.gapY}px)</span>
                <input type="range" min={40} max={280} step={4} value={settings.gapY}
                  onChange={(e) => { setSetting('gapY', Number(e.target.value)); setPosOverrides({}); }}
                  style={{ width: '100%' }} />
              </label>
              <label className="mini-field">
                <span className="mini-label">Мин. ширина узла ({settings.nodeMinW}px)</span>
                <input type="range" min={80} max={360} step={8} value={settings.nodeMinW}
                  onChange={(e) => { setSetting('nodeMinW', Number(e.target.value)); setPosOverrides({}); }}
                  style={{ width: '100%' }} />
              </label>
            </div>

            {/* ── Selected element override ── */}
            {selectedNode && effectiveSelectedColors && (
              <div className="c4-panel">
                <div className="control-header"><span className="control-label">Выбранный узел</span></div>
                <label className="mini-field">
                  <span className="mini-label">ID</span>
                  <input className="mini-input" value={selectedNode.id} readOnly />
                </label>
                <label className="mini-field">
                  <span className="mini-label">Тип</span>
                  <select className="mini-select" value={selectedNode.type}
                    onChange={(e) => mutateNode({ type: e.target.value as FlowNodeType })}>
                    {NODE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                </label>
                <label className="mini-field">
                  <span className="mini-label">Подпись</span>
                  <textarea className="mini-input c4-small-textarea"
                    value={selectedNode.label}
                    onChange={(e) => mutateNode({ label: e.target.value })} />
                </label>
                <label className="mini-field">
                  <span className="mini-label">Описание</span>
                  <input className="mini-input" value={selectedNode.description ?? ''}
                    onChange={(e) => mutateNode({ description: e.target.value || undefined })} />
                </label>
                <div className="flow-type-row" style={{ marginTop: 6 }}>
                  <span className="flow-type-name">Обводка</span>
                  <Swatch value={effectiveSelectedColors.stroke}
                    title="Переопределить обводку"
                    onChange={(v) => updateElementColor(selectedNodeId, 'stroke', v)} />
                  <span />
                </div>
                <div className="flow-type-row">
                  <span className="flow-type-name">Заливка</span>
                  <Swatch value={effectiveSelectedColors.fill}
                    title="Переопределить заливку"
                    onChange={(v) => updateElementColor(selectedNodeId, 'fill', v)} />
                  <span />
                </div>
                {selectedElemOverride && (
                  <button type="button" className="btn btn-secondary" style={{ width: '100%', marginTop: 4 }}
                    onClick={() => clearElementColor(selectedNodeId)}>
                    Сбросить цвет элемента
                  </button>
                )}
                <p className="custom-grid-hint">Перетаскивание сохраняет позицию до «Авторазметки».</p>
              </div>
            )}

            {/* ── Layout settings ── */}
            <div className="c4-panel">
              <div className="control-header"><span className="control-label">Сетка и типографика</span></div>
              {([
                ['fontSize',    'Шрифт узла',       11, 22,  1  ],
                ['nodeMinW',    'Мин. ширина',      100, 400, 10 ],
                ['nodeMinH',    'Мин. высота',       50, 200,  5 ],
                ['gapX',        'Зазор X',           30, 250,  5 ],
                ['gapY',        'Зазор Y',           30, 250,  5 ],
                ['arrowStroke', 'Толщина стрелок',    1,   5, 0.1],
                ['labelSize',   'Шрифт подписей',     9,  20,  1 ],
              ] as const).map(([key, label, min, max, step]) => (
                <label key={key} className="c4-slider-row">
                  <span>{label}</span>
                  <input type="range" min={min} max={max} step={step}
                    value={settings[key]} className="slider"
                    onChange={(e) => setSetting(key, Number(e.target.value))} />
                  <b>{settings[key]}</b>
                </label>
              ))}
            </div>

            <button type="button" className="btn btn-secondary btn-full" style={{ marginTop: 4 }}
              onClick={() => { setSettings(DEFAULT_SETTINGS); applyPreset(DEFAULT_PRESET); setElementColors({}); }}>
              Сбросить всё
            </button>
          </div>
        </aside>
      ) : (
        <button type="button" className="c4-rail-toggle c4-rail-toggle-right" onClick={() => setRightOpen(true)}>Настройки</button>
      )}
    </div>
  );
}
