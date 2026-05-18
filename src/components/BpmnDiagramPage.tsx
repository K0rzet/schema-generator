import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent, RefObject } from 'react';

type BpmnNodeType =
  | 'startEvent'
  | 'endEvent'
  | 'intermediateEvent'
  | 'messageEvent'
  | 'timerEvent'
  | 'task'
  | 'userTask'
  | 'serviceTask'
  | 'sendTask'
  | 'receiveTask'
  | 'exclusiveGateway'
  | 'parallelGateway'
  | 'inclusiveGateway'
  | 'eventGateway'
  | 'dataObject'
  | 'dataStore';
type BpmnFlowType = 'sequence' | 'message' | 'association';
type BpmnSide = 'auto' | 'top' | 'right' | 'bottom' | 'left';
type SidebarResize = 'left' | 'right';
type ViewTransform = { x: number; y: number; scale: number };

interface BpmnLane {
  id: string;
  name: string;
}

interface BpmnPool {
  id: string;
  name: string;
  lanes: BpmnLane[];
}

interface BpmnNode {
  id: string;
  name: string;
  type: BpmnNodeType;
  lane: string;
  order?: number;
}

interface BpmnFlow {
  from: string;
  to: string;
  label?: string;
  type?: BpmnFlowType;
}

interface BpmnDocument {
  title: string;
  pool: BpmnPool;
  nodes: BpmnNode[];
  flows: BpmnFlow[];
}

interface BpmnLayoutNode extends BpmnNode {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface BpmnSettings {
  titleSize: number;
  nodeTitleSize: number;
  labelSize: number;
  laneTitleSize: number;
  taskWidth: number;
  taskHeight: number;
  eventSize: number;
  gatewaySize: number;
  gapX: number;
  laneHeight: number;
  lanePadding: number;
  elementGapY: number;
  arrowStroke: number;
}

type PositionOverrides = Record<string, { x: number; y: number }>;
type FlowControls = Record<string, { offset: number; fromSide: BpmnSide; toSide: BpmnSide; labelDx?: number; labelDy?: number }>;
type DiagramSize = { w: number; h: number };

const CANVAS_W = 1900;
const CANVAS_H = 1080;
const ROUTE_NODE_LIMIT = 72;

const SAMPLE_BPMN: BpmnDocument = {
  title: 'BPMN 2.0: продажа товара',
  pool: {
    id: 'sales',
    name: 'Продажа товара',
    lanes: [
      { id: 'salesDept', name: 'Сотрудник отдела продаж' },
      { id: 'manager', name: 'Менеджер отдела продаж' },
    ],
  },
  nodes: [
    { id: 'start', name: 'Получен запрос о товарах', type: 'messageEvent', lane: 'salesDept', order: 1 },
    { id: 'prepare', name: 'Сформировать предложение', type: 'task', lane: 'salesDept', order: 2 },
    { id: 'review', name: 'Рассмотреть предложение', type: 'userTask', lane: 'manager', order: 3 },
    { id: 'approved', name: 'Предложение одобрено?', type: 'exclusiveGateway', lane: 'manager', order: 4 },
    { id: 'change', name: 'Изменить условия предложения', type: 'task', lane: 'salesDept', order: 5 },
    { id: 'send', name: 'Отправить предложение клиенту', type: 'sendTask', lane: 'salesDept', order: 6 },
    { id: 'decision', name: 'Ответ клиента', type: 'eventGateway', lane: 'salesDept', order: 7 },
    { id: 'order', name: 'Получен заказ', type: 'messageEvent', lane: 'salesDept', order: 8 },
    { id: 'process', name: 'Обработать заказ', type: 'task', lane: 'salesDept', order: 9 },
    { id: 'done', name: 'Уведомление об обработке заказа', type: 'endEvent', lane: 'salesDept', order: 10 },
    { id: 'reject', name: 'Получен отказ от предложения', type: 'messageEvent', lane: 'salesDept', order: 8 },
    { id: 'close', name: 'Закрыть предложение', type: 'task', lane: 'salesDept', order: 9 },
    { id: 'closed', name: '', type: 'endEvent', lane: 'salesDept', order: 10 },
  ],
  flows: [
    { from: 'start', to: 'prepare' },
    { from: 'prepare', to: 'review' },
    { from: 'review', to: 'approved' },
    { from: 'approved', to: 'change', label: 'не одобрено' },
    { from: 'change', to: 'prepare' },
    { from: 'approved', to: 'send', label: 'одобрено' },
    { from: 'send', to: 'decision' },
    { from: 'decision', to: 'order' },
    { from: 'order', to: 'process' },
    { from: 'process', to: 'done' },
    { from: 'decision', to: 'reject' },
    { from: 'reject', to: 'close' },
    { from: 'close', to: 'closed' },
  ],
};

const DEFAULT_SETTINGS: BpmnSettings = {
  titleSize: 26,
  nodeTitleSize: 15,
  labelSize: 13,
  laneTitleSize: 15,
  taskWidth: 170,
  taskHeight: 86,
  eventSize: 48,
  gatewaySize: 72,
  gapX: 140,
  laneHeight: 360,
  lanePadding: 58,
  elementGapY: 56,
  arrowStroke: 2,
};

const SAMPLE_JSON = JSON.stringify(SAMPLE_BPMN, null, 2);

function isBpmnDocument(value: unknown): value is BpmnDocument {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<BpmnDocument>;
  return Boolean(v.pool && Array.isArray(v.nodes) && Array.isArray(v.flows));
}

function flowKey(flow: BpmnFlow, index: number) {
  return `${index}:${flow.from}->${flow.to}`;
}

function splitText(text: string, maxChars: number, maxLines = 3): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  words.forEach((word) => {
    const next = line ? `${line} ${word}` : word;
    if (next.length > maxChars && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  });
  if (line) lines.push(line);
  return lines.slice(0, maxLines);
}

function estimateTextWidth(text: string, fontSize: number) {
  const longest = Math.max(0, ...text.split(/\s+/).map((word) => word.length), text.length <= 18 ? text.length : 0);
  return longest * fontSize * 0.62;
}

function adaptiveGapX(settings: BpmnSettings) {
  return Math.max(settings.gapX, settings.labelSize * 7.5 + 48, 120);
}

function adaptiveGapY(settings: BpmnSettings) {
  return Math.max(settings.elementGapY, settings.nodeTitleSize * 2.4 + 24, 48);
}

function isEvent(type: BpmnNodeType) {
  return type.endsWith('Event');
}

function isGateway(type: BpmnNodeType) {
  return type.endsWith('Gateway');
}

function measureNode(node: BpmnNode, settings: BpmnSettings) {
  if (isEvent(node.type)) return { w: settings.eventSize, h: settings.eventSize };
  if (isGateway(node.type)) return { w: settings.gatewaySize, h: settings.gatewaySize };
  const hasTaskIcon = ['userTask', 'serviceTask', 'sendTask', 'receiveTask'].includes(node.type);
  const iconZoneW = hasTaskIcon ? Math.max(44, settings.nodeTitleSize * 2.8) : 0;
  const baseW =
    node.type === 'dataStore'
      ? settings.taskWidth * 0.8
      : node.type === 'dataObject'
        ? settings.taskWidth * 0.62
        : settings.taskWidth;
  const baseH =
    node.type === 'dataStore'
      ? settings.taskHeight * 1.05
      : node.type === 'dataObject'
        ? settings.taskHeight * 1.1
        : settings.taskHeight;
  const textPaddingX = node.type === 'dataObject' ? 34 : 34 + iconZoneW;
  const maxReadableW = Math.max(baseW, Math.min(440, estimateTextWidth(node.name, settings.nodeTitleSize) + textPaddingX));
  const chars = Math.max(8, Math.floor((maxReadableW - iconZoneW - 22) / (settings.nodeTitleSize * 0.55)));
  const lines = splitText(node.name, chars, 8);
  const lineH = settings.nodeTitleSize + 5;
  const textH = Math.max(lineH, lines.length * lineH) + 30;
  return {
    w: Math.ceil(Math.max(baseW, maxReadableW)),
    h: Math.ceil(Math.max(baseH, textH)),
  };
}

function laneRequiredHeight(doc: BpmnDocument, laneId: string, settings: BpmnSettings) {
  const laneNodes = doc.nodes.filter((node) => node.lane === laneId);
  if (laneNodes.length === 0) return settings.laneHeight;
  const grouped = new Map<number, BpmnNode[]>();
  laneNodes.forEach((node, index) => {
    const key = node.order ?? index + 1;
    grouped.set(key, [...(grouped.get(key) ?? []), node]);
  });
  let maxStackHeight = 0;
  grouped.forEach((group) => {
    const total = group.reduce((sum, node) => sum + measureNode(node, settings).h, 0) + Math.max(0, group.length - 1) * adaptiveGapY(settings);
    maxStackHeight = Math.max(maxStackHeight, total);
  });
  return Math.max(settings.laneHeight, maxStackHeight + settings.lanePadding * 2);
}

function baseLaneFrames(doc: BpmnDocument, settings: BpmnSettings) {
  let y = 120;
  return doc.pool.lanes.map((lane) => {
    const h = laneRequiredHeight(doc, lane.id, settings);
    const frame = { ...lane, y, h };
    y += h;
    return frame;
  });
}

function normalizeNodes(doc: BpmnDocument, settings: BpmnSettings, overrides: PositionOverrides) {
  const lanes = baseLaneFrames(doc, settings);
  const laneY = new Map(lanes.map((lane) => [lane.id, lane.y]));
  const laneH = new Map(lanes.map((lane) => [lane.id, lane.h]));
  const orders = Array.from(new Set(doc.nodes.map((node, index) => node.order ?? index + 1))).sort((a, b) => a - b);
  const orderColumnX = new Map<number, number>();
  const orderWidths = new Map<number, number>();
  orders.forEach((order) => {
    const width = Math.max(
      settings.taskWidth,
      ...doc.nodes
        .filter((node, index) => (node.order ?? index + 1) === order)
        .map((node) => measureNode(node, settings).w)
    );
    orderWidths.set(order, width);
  });
  let cursorX = 70 + 74 + settings.lanePadding + 24;
  orders.forEach((order) => {
    orderColumnX.set(order, cursorX);
    cursorX += (orderWidths.get(order) ?? settings.taskWidth) + adaptiveGapX(settings);
  });
  const sorted = [...doc.nodes].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const result = sorted.map((node, index): BpmnLayoutNode => {
    const order = node.order ?? index + 1;
    const size = measureNode(node, settings);
    const laneTop = laneY.get(node.lane) ?? 120;
    const height = laneH.get(node.lane) ?? settings.laneHeight;
    const columnW = orderWidths.get(order) ?? size.w;
    const base = {
      ...node,
      x: (orderColumnX.get(order) ?? 168) + (columnW - size.w) / 2,
      y: laneTop + height / 2 - size.h / 2,
      w: size.w,
      h: size.h,
    };
    return overrides[node.id] ? { ...base, ...overrides[node.id] } : base;
  });

  const sameOrderGroups = new Map<number, BpmnLayoutNode[]>();
  result.forEach((node) => {
    const key = node.order ?? 0;
    sameOrderGroups.set(key, [...(sameOrderGroups.get(key) ?? []), node]);
  });
  sameOrderGroups.forEach((nodes) => {
    if (nodes.length < 2) return;
    nodes.forEach((node, index) => {
      if (overrides[node.id]) return;
      node.y += (index - (nodes.length - 1) / 2) * (node.h + adaptiveGapY(settings));
    });
  });
  doc.pool.lanes.forEach((lane) => {
    const laneTop = laneY.get(lane.id) ?? 120;
    const height = laneH.get(lane.id) ?? settings.laneHeight;
    const laneNodes = result
      .filter((node) => node.lane === lane.id && !overrides[node.id])
      .sort((a, b) => a.y - b.y);
    const minGap = adaptiveGapY(settings);
    laneNodes.forEach((node, index) => {
      if (index > 0) {
        const prev = laneNodes[index - 1];
        node.y = Math.max(node.y, prev.y + prev.h + minGap);
      }
      const maxY = laneTop + height - node.h - settings.lanePadding;
      if (node.y > maxY) {
        const shift = node.y - maxY;
        for (let i = 0; i <= index; i += 1) laneNodes[i].y -= shift;
      }
    });
    laneNodes.forEach((node) => {
      node.y = Math.max(laneTop + settings.lanePadding, Math.min(node.y, laneTop + height - node.h - settings.lanePadding));
    });
  });
  return result;
}

function adaptiveLaneFrames(doc: BpmnDocument, nodes: BpmnLayoutNode[], settings: BpmnSettings) {
  const base = baseLaneFrames(doc, settings);
  let y = 120;
  return base.map((lane) => {
    const laneNodes = nodes.filter((node) => node.lane === lane.id);
    const contentBottom = laneNodes.length ? Math.max(...laneNodes.map((node) => node.y + node.h + settings.lanePadding)) : y + lane.h;
    const h = Math.max(lane.h, contentBottom - y);
    const frame = { ...lane, y, h };
    y += h;
    return frame;
  });
}

function bpmnCanvasSize(nodes: BpmnLayoutNode[], lanes: ReturnType<typeof adaptiveLaneFrames>): DiagramSize {
  const maxNodeRight = nodes.length ? Math.max(...nodes.map((node) => node.x + node.w)) : 0;
  const maxLaneBottom = lanes.length ? Math.max(...lanes.map((lane) => lane.y + lane.h)) : 0;
  return {
    w: Math.ceil(Math.max(CANVAS_W, maxNodeRight + 220)),
    h: Math.ceil(Math.max(CANVAS_H, maxLaneBottom + 140)),
  };
}

function getSvgPoint(svg: SVGSVGElement, clientX: number, clientY: number) {
  const point = svg.createSVGPoint();
  point.x = clientX;
  point.y = clientY;
  return point.matrixTransform(svg.getScreenCTM()?.inverse());
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 200);
}

function buildExportSvg(svg: SVGSVGElement): SVGSVGElement {
  const sourceDefs = svg.querySelector('defs')?.cloneNode(true) as SVGDefsElement | null;
  const content = svg.querySelector('.notation-diagram-content')?.cloneNode(true) as SVGGElement | null;
  const width = Number(svg.dataset.exportWidth ?? CANVAS_W);
  const height = Number(svg.dataset.exportHeight ?? CANVAS_H);
  const exportSvgEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  exportSvgEl.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  exportSvgEl.setAttribute('width', String(width));
  exportSvgEl.setAttribute('height', String(height));
  exportSvgEl.setAttribute('viewBox', `0 0 ${width} ${height}`);
  if (sourceDefs) exportSvgEl.appendChild(sourceDefs);
  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  bg.setAttribute('width', String(width));
  bg.setAttribute('height', String(height));
  bg.setAttribute('fill', '#ffffff');
  exportSvgEl.appendChild(bg);
  if (content) {
    content.removeAttribute('transform');
    exportSvgEl.appendChild(content);
  }
  return exportSvgEl;
}

function exportSvg(svg: SVGSVGElement): void {
  const source = new XMLSerializer().serializeToString(buildExportSvg(svg));
  downloadBlob(new Blob([source], { type: 'image/svg+xml;charset=utf-8' }), 'bpmn-2-0.svg');
}

function exportPng(svg: SVGSVGElement): void {
  const source = new XMLSerializer().serializeToString(buildExportSvg(svg));
  const url = URL.createObjectURL(new Blob([source], { type: 'image/svg+xml;charset=utf-8' }));
  const width = Number(svg.dataset.exportWidth ?? CANVAS_W);
  const height = Number(svg.dataset.exportHeight ?? CANVAS_H);
  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = width * 2;
    canvas.height = height * 2;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (blob) downloadBlob(blob, 'bpmn-2-0.png');
      URL.revokeObjectURL(url);
    }, 'image/png');
  };
  img.src = url;
}

function center(node: BpmnLayoutNode) {
  return { x: node.x + node.w / 2, y: node.y + node.h / 2 };
}

function sidePoint(node: BpmnLayoutNode, side: BpmnSide, target: BpmnLayoutNode) {
  const c = center(node);
  const t = center(target);
  const autoSide =
    Math.abs(t.x - c.x) >= Math.abs(t.y - c.y)
      ? (t.x >= c.x ? 'right' : 'left')
      : (t.y >= c.y ? 'bottom' : 'top');
  const resolved = side === 'auto' ? autoSide : side;
  if (resolved === 'top') return { x: c.x, y: node.y, side: resolved };
  if (resolved === 'bottom') return { x: c.x, y: node.y + node.h, side: resolved };
  if (resolved === 'left') return { x: node.x, y: c.y, side: resolved };
  return { x: node.x + node.w, y: c.y, side: resolved };
}

function segmentHitsNode(a: { x: number; y: number }, b: { x: number; y: number }, node: BpmnLayoutNode, pad: number) {
  const x1 = node.x - pad;
  const y1 = node.y - pad;
  const x2 = node.x + node.w + pad;
  const y2 = node.y + node.h + pad;
  if (a.y === b.y) {
    const sx1 = Math.min(a.x, b.x);
    const sx2 = Math.max(a.x, b.x);
    return a.y >= y1 && a.y <= y2 && sx2 >= x1 && sx1 <= x2;
  }
  if (a.x === b.x) {
    const sy1 = Math.min(a.y, b.y);
    const sy2 = Math.max(a.y, b.y);
    return a.x >= x1 && a.x <= x2 && sy2 >= y1 && sy1 <= y2;
  }
  return false;
}

function routeCollisions(points: { x: number; y: number }[], obstacles: BpmnLayoutNode[], pad: number) {
  let count = 0;
  for (let i = 1; i < points.length; i += 1) {
    for (const obstacle of obstacles) {
      if (segmentHitsNode(points[i - 1], points[i], obstacle, pad)) count += 1;
    }
  }
  return count;
}

function routeLength(points: { x: number; y: number }[]) {
  let length = 0;
  for (let i = 1; i < points.length; i += 1) {
    length += Math.abs(points[i].x - points[i - 1].x) + Math.abs(points[i].y - points[i - 1].y);
  }
  return length;
}

function cleanRoute(points: { x: number; y: number }[]) {
  const unique: { x: number; y: number }[] = [];
  points.forEach((point) => {
    const prev = unique[unique.length - 1];
    if (!prev || prev.x !== point.x || prev.y !== point.y) unique.push(point);
  });
  return unique.filter((point, index, arr) => {
    if (index === 0 || index === arr.length - 1) return true;
    const prev = arr[index - 1];
    const next = arr[index + 1];
    return !(prev.x === point.x && point.x === next.x) && !(prev.y === point.y && point.y === next.y);
  });
}

function sortedUnique(values: number[]) {
  return Array.from(new Set(values.map((value) => Math.round(value)))).sort((a, b) => a - b);
}

function gridRoute(
  start: { x: number; y: number },
  end: { x: number; y: number },
  obstacles: BpmnLayoutNode[],
  pad: number,
  offset: number
) {
  const xs = sortedUnique([
    start.x,
    end.x,
    (start.x + end.x) / 2 + offset,
    ...obstacles.flatMap((node) => [node.x - pad, node.x + node.w + pad]),
  ]);
  const ys = sortedUnique([
    start.y,
    end.y,
    (start.y + end.y) / 2 + offset,
    ...obstacles.flatMap((node) => [node.y - pad, node.y + node.h + pad]),
  ]);
  const key = (x: number, y: number, dir: string) => `${x},${y},${dir}`;
  const startState = key(Math.round(start.x), Math.round(start.y), 'none');
  const endPrefix = `${Math.round(end.x)},${Math.round(end.y)},`;
  const distances = new Map<string, number>([[startState, 0]]);
  const previous = new Map<string, string>();
  const queue = [{ state: startState, cost: 0 }];

  while (queue.length) {
    queue.sort((a, b) => a.cost - b.cost);
    const current = queue.shift();
    if (!current || current.cost !== distances.get(current.state)) continue;
    if (current.state.startsWith(endPrefix)) {
      const points: { x: number; y: number }[] = [];
      let cursor: string | undefined = current.state;
      while (cursor) {
        const [x, y] = cursor.split(',');
        points.push({ x: Number(x), y: Number(y) });
        cursor = previous.get(cursor);
      }
      return cleanRoute(points.reverse());
    }
    const [xRaw, yRaw, dir] = current.state.split(',');
    const point = { x: Number(xRaw), y: Number(yRaw) };
    const neighbors = [
      ...xs.map((x) => ({ x, y: point.y })),
      ...ys.map((y) => ({ x: point.x, y })),
    ].filter((next) => next.x !== point.x || next.y !== point.y);
    for (const next of neighbors) {
      if (routeCollisions([point, next], obstacles, pad) > 0) continue;
      const nextDir = next.x === point.x ? 'v' : 'h';
      const bendCost = dir !== 'none' && dir !== nextDir ? 900 : 0;
      const cost = current.cost + routeLength([point, next]) + bendCost;
      const state = key(next.x, next.y, nextDir);
      if (cost < (distances.get(state) ?? Infinity)) {
        distances.set(state, cost);
        previous.set(state, current.state);
        queue.push({ state, cost });
      }
    }
  }
  return null;
}

function routeRelevantObstacles(
  points: { x: number; y: number }[],
  obstacles: BpmnLayoutNode[],
  margin: number
) {
  const minX = Math.min(...points.map((point) => point.x)) - margin;
  const maxX = Math.max(...points.map((point) => point.x)) + margin;
  const minY = Math.min(...points.map((point) => point.y)) - margin;
  const maxY = Math.max(...points.map((point) => point.y)) + margin;
  return obstacles.filter((node) =>
    node.x + node.w >= minX &&
    node.x <= maxX &&
    node.y + node.h >= minY &&
    node.y <= maxY
  );
}

function routeFlow(
  from: BpmnLayoutNode,
  to: BpmnLayoutNode,
  control: { offset: number; fromSide: BpmnSide; toSide: BpmnSide },
  obstacles: BpmnLayoutNode[],
  fast = false
) {
  const offset = control.offset;
  const start = sidePoint(from, control.fromSide, to);
  const end = sidePoint(to, control.toSide, from);
  const a = center(from);
  const b = center(to);
  const horizontal =
    start.side === 'left' || start.side === 'right' || end.side === 'left' || end.side === 'right'
      ? true
      : Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
  if (horizontal) {
    const sx = start.x;
    const ex = end.x;
    const midX = (sx + ex) / 2 + offset;
    const direct = cleanRoute([
      { x: sx, y: start.y },
      { x: midX, y: start.y },
      { x: midX, y: end.y },
      { x: ex, y: end.y },
    ]);
    const pad = 28;
    if (fast || routeCollisions(direct, obstacles, pad) === 0) return direct;
    const nearby = routeRelevantObstacles(direct, obstacles, 260);
    if (nearby.length > ROUTE_NODE_LIMIT) return direct;
    const routed = gridRoute(start, end, nearby, pad, offset);
    if (!routed) return direct;
    return [routed, direct]
      .map((points) => ({ points, score: routeCollisions(points, nearby, pad) * 100000 + (points.length - 2) * 900 + routeLength(points) }))
      .sort((a, b) => a.score - b.score)[0].points;
  }
  const sy = start.y;
  const ey = end.y;
  const midY = (sy + ey) / 2 + offset;
  const direct = cleanRoute([
    { x: start.x, y: sy },
    { x: start.x, y: midY },
    { x: end.x, y: midY },
    { x: end.x, y: ey },
  ]);
  const pad = 28;
  if (fast || routeCollisions(direct, obstacles, pad) === 0) return direct;
  const nearby = routeRelevantObstacles(direct, obstacles, 260);
  if (nearby.length > ROUTE_NODE_LIMIT) return direct;
  const routed = gridRoute(start, end, nearby, pad, offset);
  if (!routed) return direct;
  return [routed, direct]
    .map((points) => ({ points, score: routeCollisions(points, nearby, pad) * 100000 + (points.length - 2) * 900 + routeLength(points) }))
    .sort((a, b) => a.score - b.score)[0].points;
}

function pathFrom(points: { x: number; y: number }[]) {
  return points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`).join(' ');
}

function BpmnNodeShape({
  node,
  settings,
  selected,
  onPointerDown,
}: {
  node: BpmnLayoutNode;
  settings: BpmnSettings;
  selected: boolean;
  onPointerDown(event: PointerEvent<SVGGElement>): void;
}) {
  const stroke = selected ? '#f4a62a' : '#111';
  const strokeWidth = selected ? 3 : 1.7;
  const cx = node.x + node.w / 2;
  const cy = node.y + node.h / 2;
  const hasTaskIcon = ['userTask', 'serviceTask', 'sendTask', 'receiveTask'].includes(node.type);
  const iconZoneW = hasTaskIcon ? Math.max(44, settings.nodeTitleSize * 2.8) : 0;
  const textX = hasTaskIcon ? node.x + iconZoneW + (node.w - iconZoneW) / 2 - 4 : cx;
  const textW = hasTaskIcon ? Math.max(48, node.w - iconZoneW - 16) : node.w;
  const lines = splitText(node.name, Math.max(8, Math.floor(node.w / (settings.nodeTitleSize * 0.55))), 4);
  const taskLines = splitText(node.name, Math.max(8, Math.floor(textW / (settings.nodeTitleSize * 0.55))), 8);
  const text = lines.map((line, index) => (
    <text key={`${node.id}-${line}`} x={cx} y={cy - ((lines.length - 1) * (settings.nodeTitleSize + 3)) / 2 + index * (settings.nodeTitleSize + 3)} textAnchor="middle" dominantBaseline="middle" fontSize={settings.nodeTitleSize} fill="#111">
      {line}
    </text>
  ));
  const taskText = taskLines.map((line, index) => (
    <text
      key={`${node.id}-task-${line}`}
      x={textX}
      y={cy - ((taskLines.length - 1) * (settings.nodeTitleSize + 3)) / 2 + index * (settings.nodeTitleSize + 3)}
      textAnchor="middle"
      dominantBaseline="middle"
      fontSize={settings.nodeTitleSize}
      fill="#111"
    >
      {line}
    </text>
  ));

  if (isEvent(node.type)) {
    const r = node.w / 2;
    return (
      <g className="c4-node" onPointerDown={onPointerDown}>
        <circle cx={cx} cy={cy} r={r} fill="#fff" stroke={stroke} strokeWidth={strokeWidth} />
        {(node.type === 'endEvent' || node.type === 'intermediateEvent') && <circle cx={cx} cy={cy} r={r - 6} fill="none" stroke="#111" strokeWidth={node.type === 'endEvent' ? 4 : 1.4} />}
        {node.type === 'messageEvent' && <path d={`M ${cx - 15} ${cy - 10} H ${cx + 15} V ${cy + 10} H ${cx - 15} Z M ${cx - 15} ${cy - 10} L ${cx} ${cy + 2} L ${cx + 15} ${cy - 10}`} fill="none" stroke="#111" strokeWidth="1.5" />}
        {node.type === 'timerEvent' && <><circle cx={cx} cy={cy} r={r - 11} fill="none" stroke="#111" /><path d={`M ${cx} ${cy} V ${cy - 13} M ${cx} ${cy} L ${cx + 10} ${cy + 7}`} stroke="#111" /></>}
        {node.name && <text x={cx} y={node.y + node.h + settings.nodeTitleSize + 8} textAnchor="middle" fontSize={settings.labelSize}>{node.name}</text>}
      </g>
    );
  }

  if (isGateway(node.type)) {
    const d = `M ${cx} ${node.y} L ${node.x + node.w} ${cy} L ${cx} ${node.y + node.h} L ${node.x} ${cy} Z`;
    const r = settings.gatewaySize * 0.18;
    const pentagon = Array.from({ length: 5 }, (_, index) => {
      const angle = -Math.PI / 2 + index * ((Math.PI * 2) / 5);
      return `${cx + Math.cos(angle) * r},${cy + Math.sin(angle) * r}`;
    }).join(' ');
    return (
      <g className="c4-node" onPointerDown={onPointerDown}>
        <path d={d} fill="#fff" stroke={stroke} strokeWidth={strokeWidth} />
        {node.type === 'exclusiveGateway' && (
          <path d={`M ${cx - r} ${cy - r} L ${cx + r} ${cy + r} M ${cx + r} ${cy - r} L ${cx - r} ${cy + r}`} stroke="#111" strokeWidth="5" strokeLinecap="round" />
        )}
        {node.type === 'parallelGateway' && (
          <path d={`M ${cx - r * 1.25} ${cy} H ${cx + r * 1.25} M ${cx} ${cy - r * 1.25} V ${cy + r * 1.25}`} stroke="#111" strokeWidth="6" strokeLinecap="square" />
        )}
        {node.type === 'inclusiveGateway' && <circle cx={cx} cy={cy} r={r * 1.15} fill="none" stroke="#111" strokeWidth="5" />}
        {node.type === 'eventGateway' && <polygon points={pentagon} fill="none" stroke="#111" strokeWidth="3" />}
        {node.name && <text x={cx} y={node.y + node.h + settings.labelSize + 8} textAnchor="middle" fontSize={settings.labelSize}>{node.name}</text>}
      </g>
    );
  }

  if (node.type === 'dataStore') {
    const ry = 18;
    return (
      <g className="c4-node" onPointerDown={onPointerDown}>
        <path d={`M ${node.x} ${node.y + ry} C ${node.x} ${node.y - 4}, ${node.x + node.w} ${node.y - 4}, ${node.x + node.w} ${node.y + ry} L ${node.x + node.w} ${node.y + node.h - ry} C ${node.x + node.w} ${node.y + node.h + 4}, ${node.x} ${node.y + node.h + 4}, ${node.x} ${node.y + node.h - ry} Z`} fill="#fff" stroke={stroke} strokeWidth={strokeWidth} />
        <ellipse cx={cx} cy={node.y + ry} rx={node.w / 2} ry={ry} fill="#fff" stroke="#111" />
        {text}
      </g>
    );
  }

  if (node.type === 'dataObject') {
    return (
      <g className="c4-node" onPointerDown={onPointerDown}>
        <path d={`M ${node.x} ${node.y} H ${node.x + node.w - 22} L ${node.x + node.w} ${node.y + 22} V ${node.y + node.h} H ${node.x} Z M ${node.x + node.w - 22} ${node.y} V ${node.y + 22} H ${node.x + node.w}`} fill="#fff" stroke={stroke} strokeWidth={strokeWidth} />
        {text}
      </g>
    );
  }

  return (
    <g className="c4-node" onPointerDown={onPointerDown}>
      <rect x={node.x} y={node.y} width={node.w} height={node.h} rx="12" fill="#fff" stroke={stroke} strokeWidth={strokeWidth} />
      {hasTaskIcon && (
        <path
          d={`M ${node.x + iconZoneW} ${node.y + 10} V ${node.y + Math.min(node.h - 10, 42)}`}
          stroke="#e3e9f1"
          strokeWidth="1"
        />
      )}
      {node.type === 'userTask' && (
        <g transform={`translate(${node.x + 23} ${node.y + 15})`} fill="none" stroke="#111" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="0" cy="4" r="4.6" />
          <path d="M 0 9.5 V 21.5 M -9 14 H 9 M 0 21.5 L -7 31 M 0 21.5 L 7 31" />
        </g>
      )}
      {node.type === 'serviceTask' && (
        <g transform={`translate(${node.x + 25} ${node.y + 22})`} fill="none" stroke="#111" strokeWidth="1.5">
          <circle cx="0" cy="0" r="7" />
          {Array.from({ length: 8 }, (_, index) => {
            const angle = index * 45;
            return <path key={angle} d="M 0 -11 V -16" transform={`rotate(${angle})`} strokeLinecap="round" />;
          })}
        </g>
      )}
      {node.type === 'sendTask' && <path d={`M ${node.x + 13} ${node.y + 12} H ${node.x + 38} V ${node.y + 28} H ${node.x + 13} Z M ${node.x + 13} ${node.y + 12} L ${node.x + 25.5} ${node.y + 22} L ${node.x + 38} ${node.y + 12}`} fill="#111" stroke="#111" />}
      {node.type === 'receiveTask' && <path d={`M ${node.x + 13} ${node.y + 12} H ${node.x + 38} V ${node.y + 28} H ${node.x + 13} Z M ${node.x + 13} ${node.y + 12} L ${node.x + 25.5} ${node.y + 22} L ${node.x + 38} ${node.y + 12}`} fill="none" stroke="#111" />}
      {hasTaskIcon ? taskText : text}
    </g>
  );
}

function BpmnDiagram({
  doc,
  nodes,
  lanes,
  canvasSize,
  settings,
  flowControls,
  selectedNodeId,
  selectedFlowKey,
  svgRef,
  viewTransform,
  onSelectNode,
  onSelectFlow,
  onUpdateFlowControl,
  onMoveNode,
  onBeginPan,
}: {
  doc: BpmnDocument;
  nodes: BpmnLayoutNode[];
  lanes: ReturnType<typeof adaptiveLaneFrames>;
  canvasSize: DiagramSize;
  settings: BpmnSettings;
  flowControls: FlowControls;
  selectedNodeId: string;
  selectedFlowKey: string;
  svgRef: RefObject<SVGSVGElement | null>;
  viewTransform: ViewTransform;
  onSelectNode(id: string): void;
  onSelectFlow(key: string): void;
  onUpdateFlowControl(key: string, patch: Partial<{ offset: number; fromSide: BpmnSide; toSide: BpmnSide; labelDx: number; labelDy: number }>): void;
  onMoveNode(id: string, x: number, y: number): void;
  onBeginPan(event: ReactMouseEvent<SVGSVGElement>): void;
}) {
  const byId = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  const dragRef = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const flowDragRef = useRef<{ key: string; axis: 'x' | 'y'; base: number } | null>(null);
  const labelDragRef = useRef<{ key: string; dx: number; dy: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const poolX = 70;
  const laneLabelW = 74;
  const poolY = lanes[0]?.y ?? 120;
  const poolW = Math.max(1300, Math.max(...nodes.map((node) => node.x + node.w + 120)) - poolX);
  const poolH = lanes.reduce((sum, lane) => sum + lane.h, 0);
  const shouldUseFastRoutes = isDragging || doc.flows.length * Math.max(nodes.length, 1) > 4200;
  const flowRoutes = useMemo(() => doc.flows.map((flow, index) => {
    const from = byId.get(flow.from);
    const to = byId.get(flow.to);
    if (!from || !to) return null;
    const key = flowKey(flow, index);
    const control = flowControls[key] ?? { offset: 0, fromSide: 'auto' as BpmnSide, toSide: 'auto' as BpmnSide };
    const obstacles = nodes.filter((node) => node.id !== from.id && node.id !== to.id);
    const route = routeFlow(from, to, control, obstacles, shouldUseFastRoutes);
    const mid = route[Math.floor(route.length / 2)];
    const axis = Math.abs(route[1].x - route[0].x) > 0 ? 'x' as const : 'y' as const;
    const base = axis === 'x' ? (route[0].x + route[route.length - 1].x) / 2 : (route[0].y + route[route.length - 1].y) / 2;
    return { flow, key, route, mid, axis, base };
  }), [byId, doc.flows, flowControls, nodes, shouldUseFastRoutes]);

  const handlePointerMove = (event: PointerEvent<SVGSVGElement>) => {
    if (labelDragRef.current && svgRef.current) {
      const point = getSvgPoint(svgRef.current, event.clientX, event.clientY);
      const diagramPoint = {
        x: (point.x - viewTransform.x) / viewTransform.scale,
        y: (point.y - viewTransform.y) / viewTransform.scale,
      };
      onUpdateFlowControl(labelDragRef.current.key, {
        labelDx: Math.round(diagramPoint.x - labelDragRef.current.dx),
        labelDy: Math.round(diagramPoint.y - labelDragRef.current.dy),
      });
      return;
    }
    if (flowDragRef.current && svgRef.current) {
      const point = getSvgPoint(svgRef.current, event.clientX, event.clientY);
      const diagramPoint = {
        x: (point.x - viewTransform.x) / viewTransform.scale,
        y: (point.y - viewTransform.y) / viewTransform.scale,
      };
      const value = flowDragRef.current.axis === 'x' ? diagramPoint.x : diagramPoint.y;
      onUpdateFlowControl(flowDragRef.current.key, { offset: Math.round(value - flowDragRef.current.base) });
      return;
    }
    if (!dragRef.current || !svgRef.current) return;
    const point = getSvgPoint(svgRef.current, event.clientX, event.clientY);
    const diagramPoint = {
      x: (point.x - viewTransform.x) / viewTransform.scale,
      y: (point.y - viewTransform.y) / viewTransform.scale,
    };
    const moving = byId.get(dragRef.current.id);
    const lane = moving ? lanes.find((item) => item.id === moving.lane) : null;
    const y = lane ? Math.max(lane.y + settings.lanePadding, diagramPoint.y - dragRef.current.dy) : diagramPoint.y - dragRef.current.dy;
    onMoveNode(dragRef.current.id, diagramPoint.x - dragRef.current.dx, y);
  };

  const handlePointerUp = (event: PointerEvent<SVGSVGElement>) => {
    dragRef.current = null;
    flowDragRef.current = null;
    labelDragRef.current = null;
    setIsDragging(false);
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };

  return (
    <svg
      ref={svgRef}
      className="c4-svg"
      data-export-width={canvasSize.w}
      data-export-height={canvasSize.h}
      role="img"
      aria-label={doc.title}
      onMouseDown={onBeginPan}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerUp}
    >
      <defs>
        <marker id="bpmn-arrow" markerWidth="12" markerHeight="12" refX="10" refY="6" orient="auto" markerUnits="strokeWidth">
          <path d="M 0 0 L 12 6 L 0 12 z" fill="#111" />
        </marker>
        <marker id="bpmn-open-arrow" markerWidth="12" markerHeight="12" refX="10" refY="6" orient="auto" markerUnits="strokeWidth">
          <path d="M 0 0 L 12 6 L 0 12" fill="none" stroke="#111" strokeWidth="1.7" />
        </marker>
        <marker id="bpmn-message-dot" markerWidth="10" markerHeight="10" refX="4" refY="5" orient="auto">
          <circle cx="5" cy="5" r="4" fill="#fff" stroke="#111" />
        </marker>
        <pattern id="bpmn-grid" width="24" height="24" patternUnits="userSpaceOnUse">
          <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#d8e4f0" strokeWidth="0.5" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="#eef2f7" />
      <rect width="100%" height="100%" fill="url(#bpmn-grid)" />
      <g className="notation-diagram-content" transform={`translate(${viewTransform.x},${viewTransform.y}) scale(${viewTransform.scale})`} fontFamily="Inter, Arial, sans-serif">
        <text x="70" y="70" fontSize={settings.titleSize} fontWeight="900" fill="#111">{doc.title}</text>
        <rect x={poolX} y={poolY - 46} width={poolW} height="46" fill="#fff" stroke="#111" strokeWidth="1.5" />
        <text x={poolX + poolW / 2} y={poolY - 20} textAnchor="middle" fontSize={settings.laneTitleSize + 2}>{doc.pool.name}</text>
        <rect x={poolX} y={poolY} width={poolW} height={poolH} fill="#fff" stroke="#111" strokeWidth="1.5" />
        <rect x={poolX} y={poolY} width={laneLabelW} height={poolH} fill="#fff" stroke="#111" strokeWidth="1.2" />
        {lanes.map((lane, index) => {
          const y = lane.y;
          return (
            <g key={lane.id}>
              {index > 0 && <path d={`M ${poolX} ${y} H ${poolX + poolW}`} stroke="#111" strokeWidth="1.2" />}
              <text x={poolX + laneLabelW / 2} y={y + lane.h / 2} textAnchor="middle" dominantBaseline="middle" fontSize={settings.laneTitleSize} transform={`rotate(-90 ${poolX + laneLabelW / 2} ${y + lane.h / 2})`}>{lane.name}</text>
            </g>
          );
        })}

        {doc.flows.map((flow, index) => {
          const routeData = flowRoutes[index];
          if (!routeData) return null;
          const { key, route, mid, axis, base } = routeData;
          const stroke = selectedFlowKey === key ? '#f4a62a' : '#111';
          const type = flow.type ?? 'sequence';
          const control = flowControls[key] ?? { offset: 0, fromSide: 'auto' as BpmnSide, toSide: 'auto' as BpmnSide };
          const labelX = mid.x + (control.labelDx ?? 0);
          const labelY = mid.y - 5 + (control.labelDy ?? 0);
          return (
            <g key={key} className="c4-relation" onClick={() => onSelectFlow(key)}>
              <path
                d={pathFrom(route)}
                fill="none"
                stroke={stroke}
                strokeWidth={settings.arrowStroke}
                strokeDasharray={type === 'message' ? '10 8' : type === 'association' ? '4 6' : undefined}
                markerStart={type === 'message' ? 'url(#bpmn-message-dot)' : undefined}
                markerEnd={type === 'message' || type === 'association' ? 'url(#bpmn-open-arrow)' : 'url(#bpmn-arrow)'}
              />
              {flow.label && (
                <g
                  style={{ cursor: 'move' }}
                  onPointerDown={(event) => {
                    if (!svgRef.current) return;
                    event.preventDefault();
                    event.stopPropagation();
                    const point = getSvgPoint(svgRef.current, event.clientX, event.clientY);
                    const diagramPoint = {
                      x: (point.x - viewTransform.x) / viewTransform.scale,
                      y: (point.y - viewTransform.y) / viewTransform.scale,
                    };
                    labelDragRef.current = {
                      key,
                      dx: diagramPoint.x - (control.labelDx ?? 0),
                      dy: diagramPoint.y - (control.labelDy ?? 0),
                    };
                    onSelectFlow(key);
                    event.currentTarget.ownerSVGElement?.setPointerCapture(event.pointerId);
                  }}
                >
                  <text x={labelX} y={labelY} textAnchor="middle" fontSize={settings.labelSize} fill="#111">{flow.label}</text>
                </g>
              )}
              {selectedFlowKey === key && (
                <circle
                  cx={mid.x}
                  cy={mid.y}
                  r="7"
                  fill="#fff"
                  stroke="#f4a62a"
                  strokeWidth="2.5"
              onPointerDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    flowDragRef.current = { key, axis, base };
                    setIsDragging(true);
                    event.currentTarget.ownerSVGElement?.setPointerCapture(event.pointerId);
                  }}
                />
              )}
            </g>
          );
        })}

        {nodes.map((node) => (
          <BpmnNodeShape
            key={node.id}
            node={node}
            settings={settings}
            selected={selectedNodeId === node.id}
            onPointerDown={(event) => {
              if (!svgRef.current) return;
              event.preventDefault();
              event.stopPropagation();
              const point = getSvgPoint(svgRef.current, event.clientX, event.clientY);
              const diagramPoint = {
                x: (point.x - viewTransform.x) / viewTransform.scale,
                y: (point.y - viewTransform.y) / viewTransform.scale,
              };
              dragRef.current = { id: node.id, dx: diagramPoint.x - node.x, dy: diagramPoint.y - node.y };
              setIsDragging(true);
              onSelectNode(node.id);
              event.currentTarget.ownerSVGElement?.setPointerCapture(event.pointerId);
            }}
          />
        ))}
      </g>
    </svg>
  );
}

const BPMN_AI_PROMPT = `Ты эксперт по BPMN 2.0. Сгенерируй JSON для BPMN-диаграммы процесса.

Верни строго валидный JSON без Markdown и без координат. Используй такую структуру:

{
  "title": "BPMN 2.0: название процесса",
  "pool": {
    "id": "process",
    "name": "Название пула",
    "lanes": [
      { "id": "sales", "name": "Отдел продаж" },
      { "id": "manager", "name": "Менеджер" }
    ]
  },
  "nodes": [
    { "id": "start", "name": "Получен запрос", "type": "messageEvent", "lane": "sales", "order": 1 },
    { "id": "prepare", "name": "Подготовить предложение", "type": "task", "lane": "sales", "order": 2 },
    { "id": "review", "name": "Проверить предложение", "type": "userTask", "lane": "manager", "order": 3 },
    { "id": "decision", "name": "Одобрено?", "type": "exclusiveGateway", "lane": "manager", "order": 4 },
    { "id": "send", "name": "Отправить клиенту", "type": "sendTask", "lane": "sales", "order": 5 },
    { "id": "end", "name": "Процесс завершён", "type": "endEvent", "lane": "sales", "order": 6 }
  ],
  "flows": [
    { "from": "start", "to": "prepare", "type": "sequence" },
    { "from": "prepare", "to": "review", "type": "sequence" },
    { "from": "review", "to": "decision", "type": "sequence" },
    { "from": "decision", "to": "send", "label": "да", "type": "sequence" },
    { "from": "send", "to": "end", "type": "sequence" }
  ]
}

Правила:
- coordinates/x/y не добавляй.
- lane должен ссылаться на pool.lanes[].id.
- order задаёт колонку слева направо; элементы с одинаковым order будут размещены в одной колонке с вертикальным зазором.
- nodes[].type: startEvent, messageEvent, timerEvent, intermediateEvent, endEvent, task, userTask, serviceTask, sendTask, receiveTask, exclusiveGateway, parallelGateway, inclusiveGateway, eventGateway, dataObject, dataStore.
- flows[].type: sequence, message, association.
- flows[].from/to должны ссылаться на nodes[].id.
- sequence flow соединяет элементы внутри одного процесса/пула; message flow показывает коммуникацию между участниками/пулами; association связывает данные/аннотации с действиями.
- startEvent обычно один на сценарий; endEvent завершает ветку; gateway должен иметь понятные входящие/исходящие условия.
- exclusiveGateway (XOR) выбирает одну ветку; parallelGateway (AND) запускает/синхронизирует все ветки; inclusiveGateway (OR) выбирает одну или несколько веток; eventGateway ожидает одно из событий.
- task — абстрактная работа; userTask — действие человека; serviceTask — автоматическая интеграция/сервис; sendTask/receiveTask — отправка/получение сообщения.
- Делай процесс читаемым: не создавай лишние узлы, группируй действия по дорожкам.

Описание процесса: [ВСТАВЬ ОПИСАНИЕ ПРОЦЕССА]`;

function BpmnInstructionModal({ onClose }: { onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const copyPrompt = () => {
    navigator.clipboard.writeText(BPMN_AI_PROMPT).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  return (
    <div className="c4-modal-overlay" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="c4-modal" onClick={(event) => event.stopPropagation()}>
        <div className="c4-modal-header">
          <h2 className="c4-modal-title">Инструкция: BPMN 2.0</h2>
          <button type="button" className="c4-modal-close" onClick={onClose}>×</button>
        </div>
        <div className="c4-modal-body">
          <section className="c4-instr-section">
            <h3 className="c4-instr-h3">Ожидаемый JSON</h3>
            <ol className="c4-instr-steps">
              <li>JSON описывает процесс без координат: редактор сам строит пул, дорожки, сетку и ортогональные потоки.</li>
              <li><code>pool.lanes</code> задаёт дорожки, <code>nodes</code> — BPMN-элементы, <code>flows</code> — связи между ними.</li>
              <li><code>order</code> управляет колонками слева направо. Одинаковый <code>order</code> размещает элементы в одной колонке.</li>
              <li>Дорожки автоматически расширяются под контент, а их минимальную высоту и отступы можно менять справа.</li>
            </ol>
          </section>

          <section className="c4-instr-section">
            <div className="c4-instr-section-header">
              <h3 className="c4-instr-h3">Промпт для ИИ</h3>
              <button type="button" className="btn btn-primary c4-copy-btn" onClick={copyPrompt}>{copied ? '✓ Скопировано' : 'Копировать'}</button>
            </div>
            <pre className="c4-instr-code">{BPMN_AI_PROMPT}</pre>
          </section>

          <section className="c4-instr-section">
            <h3 className="c4-instr-h3">Поля</h3>
            <table className="c4-instr-table">
              <thead><tr><th>Поле</th><th>Тип / значения</th><th>Назначение</th></tr></thead>
              <tbody>
                <tr><td><code>title</code></td><td>string</td><td>Название диаграммы.</td></tr>
                <tr><td><code>pool.id</code></td><td>string</td><td>Уникальный ID пула.</td></tr>
                <tr><td><code>pool.name</code></td><td>string</td><td>Название процесса в шапке пула.</td></tr>
                <tr><td><code>pool.lanes[].id</code></td><td>string</td><td>ID дорожки, используется в <code>nodes[].lane</code>.</td></tr>
                <tr><td><code>pool.lanes[].name</code></td><td>string</td><td>Подпись дорожки.</td></tr>
                <tr><td><code>nodes[].id</code></td><td>string</td><td>Уникальный ID элемента.</td></tr>
                <tr><td><code>nodes[].name</code></td><td>string</td><td>Подпись элемента.</td></tr>
                <tr><td><code>nodes[].type</code></td><td>event/task/gateway/data type</td><td>Тип BPMN-фигуры.</td></tr>
                <tr><td><code>nodes[].lane</code></td><td>lane id</td><td>Дорожка, в которой находится элемент.</td></tr>
                <tr><td><code>nodes[].order</code></td><td>number</td><td>Колонка на автосетке слева направо.</td></tr>
                <tr><td><code>flows[].from/to</code></td><td>node id</td><td>Источник и цель потока.</td></tr>
                <tr><td><code>flows[].label</code></td><td>string?</td><td>Условие или подпись потока.</td></tr>
                <tr><td><code>flows[].type</code></td><td><code>sequence</code> | <code>message</code> | <code>association</code></td><td>Тип соединения BPMN.</td></tr>
              </tbody>
            </table>
          </section>

          <section className="c4-instr-section">
            <h3 className="c4-instr-h3">Поддерживаемые типы элементов</h3>
            <p className="c4-json-guide">События: <code>startEvent</code>, <code>messageEvent</code>, <code>timerEvent</code>, <code>intermediateEvent</code>, <code>endEvent</code>. Задачи: <code>task</code>, <code>userTask</code>, <code>serviceTask</code>, <code>sendTask</code>, <code>receiveTask</code>. Шлюзы: <code>exclusiveGateway</code>, <code>parallelGateway</code>, <code>inclusiveGateway</code>, <code>eventGateway</code>. Данные: <code>dataObject</code>, <code>dataStore</code>.</p>
          </section>

          <section className="c4-instr-section">
            <h3 className="c4-instr-h3">Нотация BPMN 2.0</h3>
            <ol className="c4-instr-steps">
              <li><strong>Pool</strong>: граница процесса или участника. Внутри пула находятся дорожки и элементы одного процесса.</li>
              <li><strong>Lane</strong>: роль, отдел, система или исполнитель внутри пула. Узел должен лежать в той lane, где реально выполняется действие.</li>
              <li><strong>Start event</strong>: начало процесса. Обычно тонкий круг без входящих sequence flow.</li>
              <li><strong>Intermediate event</strong>: событие в середине процесса: ожидание, получение, таймер, внешнее условие.</li>
              <li><strong>Message event</strong>: событие отправки/получения сообщения. Используй для взаимодействия с другим участником.</li>
              <li><strong>Timer event</strong>: ожидание времени, дедлайн, SLA, повторная попытка через интервал.</li>
              <li><strong>End event</strong>: завершение ветки процесса. Обычно жирный круг без исходящих sequence flow.</li>
              <li><strong>Task</strong>: атомарная работа. Если исполнитель не важен, используй <code>task</code>.</li>
              <li><strong>User task</strong>: работа человека в интерфейсе или вручную.</li>
              <li><strong>Service task</strong>: автоматический вызов сервиса, API, интеграции или фоновой логики.</li>
              <li><strong>Send task</strong>: действие отправляет сообщение другому участнику.</li>
              <li><strong>Receive task</strong>: действие ожидает/принимает сообщение.</li>
              <li><strong>Exclusive gateway XOR</strong>: выбирается ровно одна ветка. Исходящие sequence flow должны иметь условия.</li>
              <li><strong>Parallel gateway AND</strong>: все исходящие ветки запускаются параллельно или все входящие ветки синхронизируются.</li>
              <li><strong>Inclusive gateway OR</strong>: выбирается одна или несколько веток, затем они могут синхронизироваться.</li>
              <li><strong>Event gateway</strong>: дальнейшая ветка определяется тем, какое событие наступило первым.</li>
              <li><strong>Sequence flow</strong>: сплошная стрелка порядка выполнения внутри процесса. Не используй её для коммуникации между разными пулами.</li>
              <li><strong>Message flow</strong>: пунктирная стрелка сообщения между участниками/пулами, а не порядок выполнения внутри lane.</li>
              <li><strong>Association</strong>: пунктирная связь с данными, аннотацией или артефактом; она не управляет процессом.</li>
              <li><strong>Data object</strong>: документ, файл, форма или данные, используемые задачей.</li>
              <li><strong>Data store</strong>: долговременное хранилище: база данных, реестр, архив.</li>
              <li><strong>Развилки и слияния</strong>: gateway, который развёл поток, обычно должен иметь парный gateway для слияния, если ветки продолжаются дальше.</li>
              <li><strong>Читаемость</strong>: двигай процесс слева направо через <code>order</code>, не смешивай в одной lane действия разных ролей, не проводи sequence flow через чужие элементы.</li>
            </ol>
          </section>
        </div>
      </div>
    </div>
  );
}

export default function BpmnDiagramPage() {
  const [jsonText, setJsonText] = useState(SAMPLE_JSON);
  const [settings, setSettings] = useState<BpmnSettings>(DEFAULT_SETTINGS);
  const [positionOverrides, setPositionOverrides] = useState<PositionOverrides>({});
  const [flowControls, setFlowControls] = useState<FlowControls>({});
  const [selectedNodeId, setSelectedNodeId] = useState('start');
  const [selectedFlowKey, setSelectedFlowKey] = useState('');
  const [vt, setVt] = useState<ViewTransform>({ x: 24, y: 24, scale: 0.6 });
  const [panDrag, setPanDrag] = useState<{ mx0: number; my0: number; px0: number; py0: number } | null>(null);
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [leftWidth, setLeftWidth] = useState(360);
  const [rightWidth, setRightWidth] = useState(340);
  const [showInstructions, setShowInstructions] = useState(false);
  const [sidebarResize, setSidebarResize] = useState<{ side: SidebarResize; mx0: number; width0: number } | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const canvasRef = useRef<HTMLElement | null>(null);
  const deferredJsonText = useDeferredValue(jsonText);

  const parsed = useMemo(() => {
    try {
      const value = JSON.parse(deferredJsonText);
      if (!isBpmnDocument(value)) return { doc: null, error: 'JSON должен содержать pool, nodes и flows.' };
      return { doc: value, error: '' };
    } catch (error) {
      return { doc: null, error: error instanceof Error ? error.message : 'Некорректный JSON.' };
    }
  }, [deferredJsonText]);

  const nodes = useMemo(
    () => (parsed.doc ? normalizeNodes(parsed.doc, settings, positionOverrides) : []),
    [parsed.doc, settings, positionOverrides]
  );
  const lanes = useMemo(
    () => (parsed.doc ? adaptiveLaneFrames(parsed.doc, nodes, settings) : []),
    [parsed.doc, nodes, settings]
  );
  const canvasSize = useMemo(() => bpmnCanvasSize(nodes, lanes), [nodes, lanes]);
  const selectedNode = nodes.find((node) => node.id === selectedNodeId) ?? null;
  const selectedFlowIndex = parsed.doc?.flows.findIndex((flow, index) => flowKey(flow, index) === selectedFlowKey) ?? -1;
  const selectedFlow = selectedFlowIndex >= 0 && parsed.doc ? parsed.doc.flows[selectedFlowIndex] : null;
  const selectedFlowControl = flowControls[selectedFlowKey] ?? { offset: 0, fromSide: 'auto' as BpmnSide, toSide: 'auto' as BpmnSide, labelDx: 0, labelDy: 0 };

  const setSetting = (key: keyof BpmnSettings, value: number) => setSettings((prev) => ({ ...prev, [key]: value }));
  const mutateDoc = (updater: (doc: BpmnDocument) => void) => {
    if (!parsed.doc) return;
    const next = JSON.parse(JSON.stringify(parsed.doc)) as BpmnDocument;
    updater(next);
    setJsonText(JSON.stringify(next, null, 2));
  };
  const updateSelectedFlowControl = (patch: Partial<{ offset: number; fromSide: BpmnSide; toSide: BpmnSide; labelDx: number; labelDy: number }>) => {
    if (!selectedFlowKey) return;
    setFlowControls((prev) => ({
      ...prev,
      [selectedFlowKey]: {
        offset: prev[selectedFlowKey]?.offset ?? 0,
        fromSide: prev[selectedFlowKey]?.fromSide ?? 'auto',
        toSide: prev[selectedFlowKey]?.toSide ?? 'auto',
        labelDx: prev[selectedFlowKey]?.labelDx ?? 0,
        labelDy: prev[selectedFlowKey]?.labelDy ?? 0,
        ...patch,
      },
    }));
  };

  const fitToScreen = useCallback(() => {
    const container = canvasRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const scale = Math.max(0.04, Math.min((rect.width - 80) / canvasSize.w, (rect.height - 80) / canvasSize.h, 2));
    setVt({ x: (rect.width - canvasSize.w * scale) / 2, y: (rect.height - canvasSize.h * scale) / 2, scale });
  }, [canvasSize]);

  const handleBeginPan = useCallback((event: ReactMouseEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    const target = event.target as Element | null;
    if (target?.closest?.('.c4-node, .c4-relation')) return;
    setSelectedNodeId('');
    setSelectedFlowKey('');
    setPanDrag({ mx0: event.clientX, my0: event.clientY, px0: vt.x, py0: vt.y });
  }, [vt.x, vt.y]);

  useEffect(() => {
    const onMove = (event: MouseEvent) => {
      if (!panDrag) return;
      setVt((prev) => ({ ...prev, x: panDrag.px0 + (event.clientX - panDrag.mx0), y: panDrag.py0 + (event.clientY - panDrag.my0) }));
    };
    const onUp = () => setPanDrag(null);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [panDrag]);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      const mx = event.clientX - rect.left;
      const my = event.clientY - rect.top;
      const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1;
      setVt((prev) => {
        const nextScale = Math.max(0.1, Math.min(5, prev.scale * factor));
        return { x: mx - (mx - prev.x) * (nextScale / prev.scale), y: my - (my - prev.y) * (nextScale / prev.scale), scale: nextScale };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  useEffect(() => {
    const onMove = (event: MouseEvent) => {
      if (!sidebarResize) return;
      const delta = event.clientX - sidebarResize.mx0;
      if (sidebarResize.side === 'left') setLeftWidth(Math.max(280, Math.min(560, sidebarResize.width0 + delta)));
      else setRightWidth(Math.max(280, Math.min(560, sidebarResize.width0 - delta)));
    };
    const onUp = () => setSidebarResize(null);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [sidebarResize]);

  return (
    <div className="c4-workspace">
      {leftOpen ? (
        <aside className="c4-sidebar" style={{ width: leftWidth }}>
          <div className="c4-resize-handle c4-resize-handle-left" onMouseDown={(event) => {
            event.preventDefault();
            setSidebarResize({ side: 'left', mx0: event.clientX, width0: leftWidth });
          }} />
          <div className="sidebar-header">
            <h1 className="app-title">BPMN 2.0</h1>
            <button type="button" className="btn btn-secondary c4-instr-btn" onClick={() => setShowInstructions(true)} title="Инструкция">?</button>
            <button type="button" className="sidebar-toggle-btn" onClick={() => setLeftOpen(false)} title="Скрыть левую панель">×</button>
          </div>
          <div className="sidebar-body c4-editor-body">
            <label className="field-label">bpmn.json</label>
            <textarea className="schema-input c4-json-input" value={jsonText} onChange={(event) => setJsonText(event.target.value)} spellCheck={false} />
            <div className={`schema-status${parsed.error ? ' schema-status--error' : ''}`}>{parsed.error || `${nodes.length} элементов · ${parsed.doc?.flows.length ?? 0} потоков`}</div>
            <div className="btn-row">
              <button type="button" className="btn btn-secondary" onClick={() => setJsonText(SAMPLE_JSON)}>Пример</button>
              <button type="button" className="btn btn-secondary" onClick={() => setPositionOverrides({})}>Автосетка</button>
            </div>
            <div className="c4-panel">
              <div className="control-header"><span className="control-label">Экспорт</span></div>
              <div className="btn-row">
                <button type="button" className="btn btn-primary" onClick={() => svgRef.current && exportSvg(svgRef.current)}>SVG</button>
                <button type="button" className="btn btn-primary" onClick={() => svgRef.current && exportPng(svgRef.current)}>PNG</button>
              </div>
            </div>
            <div className="c4-json-guide">
              <strong>JSON для ИИ</strong>
              <p>Описание процесса без координат: пул, дорожки, элементы BPMN и потоки. Редактор раскладывает по дорожкам, ручные правки остаются отдельно.</p>
            </div>
          </div>
        </aside>
      ) : <button type="button" className="c4-rail-toggle c4-rail-toggle-left" onClick={() => setLeftOpen(true)}>JSON</button>}

      <main ref={canvasRef} className="c4-canvas-wrap" style={{ cursor: panDrag ? 'grabbing' : 'default' }}>
        <div className="c4-floating-controls"><button type="button" className="btn btn-secondary" onClick={fitToScreen}>Вписать</button></div>
        {parsed.doc && (
          <div className="c4-stage">
            <BpmnDiagram
              doc={parsed.doc}
              nodes={nodes}
              lanes={lanes}
              canvasSize={canvasSize}
              settings={settings}
              flowControls={flowControls}
              selectedNodeId={selectedNodeId}
              selectedFlowKey={selectedFlowKey}
              svgRef={svgRef}
              viewTransform={vt}
              onSelectNode={setSelectedNodeId}
              onSelectFlow={setSelectedFlowKey}
              onUpdateFlowControl={(key, patch) => {
                setFlowControls((prev) => ({
                  ...prev,
                  [key]: {
                    offset: prev[key]?.offset ?? 0,
                    fromSide: prev[key]?.fromSide ?? 'auto',
                    toSide: prev[key]?.toSide ?? 'auto',
                    ...patch,
                  },
                }));
              }}
              onMoveNode={(id, x, y) => setPositionOverrides((prev) => ({ ...prev, [id]: { x: Math.round(x), y: Math.round(y) } }))}
              onBeginPan={handleBeginPan}
            />
          </div>
        )}
        <div className="c4-zoom-indicator">{Math.round(vt.scale * 100)}%</div>
      </main>

      {rightOpen ? (
        <aside className="c4-sidebar c4-sidebar-right" style={{ width: rightWidth }}>
          <div className="c4-resize-handle c4-resize-handle-right" onMouseDown={(event) => {
            event.preventDefault();
            setSidebarResize({ side: 'right', mx0: event.clientX, width0: rightWidth });
          }} />
          <div className="sidebar-header">
            <h1 className="app-title">Настройки</h1>
            <button type="button" className="sidebar-toggle-btn" onClick={() => setRightOpen(false)} title="Скрыть правую панель">×</button>
          </div>
          <div className="sidebar-body c4-editor-body">
            <div className="c4-panel">
              <div className="control-header"><span className="control-label">Типографика и сетка</span></div>
              {([
                ['nodeTitleSize', 'Текст элемента', 9, 32],
                ['labelSize', 'Подписи стрелок', 9, 28],
                ['laneTitleSize', 'Дорожки', 10, 28],
                ['taskWidth', 'Ширина задач', 100, 260],
                ['taskHeight', 'Высота задач', 54, 150],
                ['eventSize', 'События', 32, 90],
                ['gatewaySize', 'Шлюзы', 46, 112],
                ['gapX', 'Зазор X', 70, 280],
                ['laneHeight', 'Мин. высота дорожки', 220, 560],
                ['lanePadding', 'Отступ дорожки', 24, 120],
                ['elementGapY', 'Зазор внутри', 24, 140],
                ['arrowStroke', 'Толщина стрелок', 1, 6],
              ] as const).map(([key, label, min, max]) => (
                <label key={key} className="c4-slider-row">
                  <span>{label}</span>
                  <input type="range" min={min} max={max} step={key === 'arrowStroke' ? 0.1 : 1} value={settings[key]} onChange={(event) => setSetting(key, Number(event.target.value))} className="slider" />
                  <b>{settings[key]}</b>
                </label>
              ))}
            </div>
            {selectedNode && (
              <div className="c4-panel">
                <div className="control-header"><span className="control-label">Элемент BPMN</span></div>
                <label className="mini-field"><span className="mini-label">Элемент</span><select className="mini-select" value={selectedNode.id} onChange={(event) => setSelectedNodeId(event.target.value)}>{nodes.map((node) => <option key={node.id} value={node.id}>{node.name || node.id}</option>)}</select></label>
                <label className="mini-field"><span className="mini-label">Название</span><input className="mini-input" value={selectedNode.name} onChange={(event) => mutateDoc((doc) => { const node = doc.nodes.find((item) => item.id === selectedNode.id); if (node) node.name = event.target.value; })} /></label>
                <label className="mini-field"><span className="mini-label">Тип</span><select className="mini-select" value={selectedNode.type} onChange={(event) => mutateDoc((doc) => { const node = doc.nodes.find((item) => item.id === selectedNode.id); if (node) node.type = event.target.value as BpmnNodeType; })}>
                  <option value="startEvent">startEvent</option><option value="messageEvent">messageEvent</option><option value="timerEvent">timerEvent</option><option value="intermediateEvent">intermediateEvent</option><option value="endEvent">endEvent</option>
                  <option value="task">task</option><option value="userTask">userTask</option><option value="serviceTask">serviceTask</option><option value="sendTask">sendTask</option><option value="receiveTask">receiveTask</option>
                  <option value="exclusiveGateway">exclusiveGateway</option><option value="parallelGateway">parallelGateway</option><option value="inclusiveGateway">inclusiveGateway</option><option value="eventGateway">eventGateway</option>
                  <option value="dataObject">dataObject</option><option value="dataStore">dataStore</option>
                </select></label>
                <label className="mini-field"><span className="mini-label">Дорожка</span><select className="mini-select" value={selectedNode.lane} onChange={(event) => mutateDoc((doc) => { const node = doc.nodes.find((item) => item.id === selectedNode.id); if (node) node.lane = event.target.value; })}>{parsed.doc?.pool.lanes.map((lane) => <option key={lane.id} value={lane.id}>{lane.name}</option>)}</select></label>
              </div>
            )}
            {parsed.doc && (
              <div className="c4-panel">
                <div className="control-header"><span className="control-label">Потоки</span></div>
                <label className="mini-field"><span className="mini-label">Поток</span><select className="mini-select" value={selectedFlowKey} onChange={(event) => setSelectedFlowKey(event.target.value)}><option value="">Выберите поток</option>{parsed.doc.flows.map((flow, index) => <option key={flowKey(flow, index)} value={flowKey(flow, index)}>{flow.from} → {flow.to}</option>)}</select></label>
                {selectedFlow && (
                  <>
                    <label className="mini-field"><span className="mini-label">Подпись</span><input className="mini-input" value={selectedFlow.label ?? ''} onChange={(event) => mutateDoc((doc) => { doc.flows[selectedFlowIndex].label = event.target.value; })} /></label>
                    <label className="mini-field"><span className="mini-label">Тип</span><select className="mini-select" value={selectedFlow.type ?? 'sequence'} onChange={(event) => mutateDoc((doc) => { doc.flows[selectedFlowIndex].type = event.target.value as BpmnFlowType; })}><option value="sequence">sequence</option><option value="message">message</option><option value="association">association</option></select></label>
                    <label className="c4-slider-row"><span>Изгиб</span><input type="range" min={-220} max={220} value={selectedFlowControl.offset} onChange={(event) => updateSelectedFlowControl({ offset: Number(event.target.value) })} className="slider" /><b>{selectedFlowControl.offset}</b></label>
                    <label className="c4-slider-row"><span>Подпись X</span><input type="range" min={-260} max={260} value={selectedFlowControl.labelDx ?? 0} onChange={(event) => updateSelectedFlowControl({ labelDx: Number(event.target.value) })} className="slider" /><b>{selectedFlowControl.labelDx ?? 0}</b></label>
                    <label className="c4-slider-row"><span>Подпись Y</span><input type="range" min={-160} max={160} value={selectedFlowControl.labelDy ?? 0} onChange={(event) => updateSelectedFlowControl({ labelDy: Number(event.target.value) })} className="slider" /><b>{selectedFlowControl.labelDy ?? 0}</b></label>
                    <div className="custom-grid-row">
                      <label className="mini-field"><span className="mini-label">Выход</span><select className="mini-select" value={selectedFlowControl.fromSide} onChange={(event) => updateSelectedFlowControl({ fromSide: event.target.value as BpmnSide })}><option value="auto">auto</option><option value="top">top</option><option value="right">right</option><option value="bottom">bottom</option><option value="left">left</option></select></label>
                      <label className="mini-field"><span className="mini-label">Вход</span><select className="mini-select" value={selectedFlowControl.toSide} onChange={(event) => updateSelectedFlowControl({ toSide: event.target.value as BpmnSide })}><option value="auto">auto</option><option value="top">top</option><option value="right">right</option><option value="bottom">bottom</option><option value="left">left</option></select></label>
                    </div>
                    <div className="btn-row">
                      <button type="button" className="btn btn-secondary" onClick={() => updateSelectedFlowControl({ offset: 0, fromSide: 'auto', toSide: 'auto', labelDx: 0, labelDy: 0 })}>Сбросить поток</button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </aside>
      ) : <button type="button" className="c4-rail-toggle c4-rail-toggle-right" onClick={() => setRightOpen(true)}>Настройки</button>}
      {showInstructions && <BpmnInstructionModal onClose={() => setShowInstructions(false)} />}
    </div>
  );
}
