import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent, RefObject } from 'react';

type C4Shape = 'person' | 'container' | 'system' | 'database';

interface C4ItemInput {
  id: string;
  name: string;
  description?: string;
  technology?: string;
  kind?: C4Shape;
  color?: string;
}

interface C4Relationship {
  from: string;
  to: string;
  label: string;
  technology?: string;
}

interface C4Document {
  title: string;
  description?: string;
  system: {
    id: string;
    name: string;
    type?: string;
  };
  people?: C4ItemInput[];
  containers?: C4ItemInput[];
  externalSystems?: C4ItemInput[];
  relationships: C4Relationship[];
}

interface C4Element extends C4ItemInput {
  lane: 'people' | 'containers' | 'externalSystems';
  type: string;
  shape: C4Shape;
  x: number;
  y: number;
  w: number;
  h: number;
  label: {
    title: string[];
    meta: string;
    description: string[];
  };
}

interface C4LayoutSettings {
  titleSize: number;
  nodeTitleSize: number;
  nodeMetaSize: number;
  nodeBodySize: number;
  relationSize: number;
  nodeWidth: number;
  nodeHeight: number;
  minGapX: number;
  minGapY: number;
  gapX: number;
  gapY: number;
  arrowStroke: number;
}

type PositionOverrides = Record<string, { x: number; y: number }>;
type RelationOffsets = Record<string, number>;
type RelationLabelOffsets = Record<string, { dx: number; dy: number }>;
type ViewTransform = { x: number; y: number; scale: number };
type SidebarResize = 'left' | 'right';
type Bounds = { x: number; y: number; w: number; h: number };

const CANVAS_W = 1900;
const CANVAS_H = 1080;

const SAMPLE_C4: C4Document = {
  title: 'Диаграмма контейнеров интернет-банка',
  description: 'Простой JSON без координат: ИИ описывает элементы и связи, редактор строит сетку сам.',
  system: {
    id: 'banking',
    name: 'Система интернет-банка',
    type: 'Программная система',
  },
  people: [
    {
      id: 'customer',
      name: 'Клиент банка',
      description: 'Пользователь банка с личными счетами и доступом к интернет-банку.',
      kind: 'person',
      color: '#124f86',
    },
  ],
  containers: [
    {
      id: 'web',
      name: 'Веб-приложение',
      technology: 'Java и Spring MVC',
      description: 'Отдаёт статический контент и single-page приложение интернет-банка.',
      kind: 'container',
    },
    {
      id: 'spa',
      name: 'SPA приложение',
      technology: 'JavaScript и Angular',
      description: 'Даёт клиентам функциональность интернет-банка в браузере.',
      kind: 'container',
    },
    {
      id: 'mobile',
      name: 'Мобильное приложение',
      technology: 'Xamarin',
      description: 'Даёт часть функций интернет-банка на мобильном устройстве.',
      kind: 'container',
    },
    {
      id: 'api',
      name: 'API приложение',
      technology: 'Java и Spring MVC',
      description: 'Предоставляет функции интернет-банка через JSON/HTTPS API.',
      kind: 'container',
    },
    {
      id: 'db',
      name: 'База данных',
      technology: 'Схема Oracle Database',
      description: 'Хранит регистрации, хэши паролей, права доступа и журналы.',
      kind: 'database',
    },
  ],
  externalSystems: [
    {
      id: 'email',
      name: 'Почтовая система',
      description: 'Внутренняя корпоративная почтовая система Microsoft Exchange.',
      kind: 'system',
      color: '#9a9a9a',
    },
    {
      id: 'mainframe',
      name: 'Банковский мейнфрейм',
      description: 'Хранит ключевые банковские данные о клиентах, счетах и транзакциях.',
      kind: 'system',
      color: '#9a9a9a',
    },
  ],
  relationships: [
    { from: 'customer', to: 'web', label: 'Открывает сайт интернет-банка', technology: 'HTTPS' },
    { from: 'customer', to: 'spa', label: 'Смотрит балансы и создаёт платежи' },
    { from: 'customer', to: 'mobile', label: 'Смотрит балансы и создаёт платежи' },
    { from: 'web', to: 'spa', label: 'Доставляет приложение в браузер клиента' },
    { from: 'spa', to: 'api', label: 'Вызывает API', technology: 'JSON/HTTPS' },
    { from: 'mobile', to: 'api', label: 'Вызывает API', technology: 'JSON/HTTPS' },
    { from: 'api', to: 'db', label: 'Читает и записывает данные', technology: 'JDBC' },
    { from: 'api', to: 'email', label: 'Отправляет письма', technology: 'SMTP' },
    { from: 'api', to: 'mainframe', label: 'Вызывает банковское API', technology: 'XML/HTTPS' },
    { from: 'customer', to: 'email', label: 'Получает письма' },
  ],
};

const DEFAULT_SETTINGS: C4LayoutSettings = {
  titleSize: 28,
  nodeTitleSize: 24,
  nodeMetaSize: 13,
  nodeBodySize: 17,
  relationSize: 16,
  nodeWidth: 260,
  nodeHeight: 150,
  minGapX: 90,
  minGapY: 90,
  gapX: 120,
  gapY: 140,
  arrowStroke: 1.7,
};

const SAMPLE_JSON = JSON.stringify(SAMPLE_C4, null, 2);

function relationKey(rel: C4Relationship, index: number): string {
  return `${index}:${rel.from}->${rel.to}`;
}

function isC4Document(value: unknown): value is C4Document {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<C4Document>;
  return Boolean(v.system && typeof v.system === 'object' && Array.isArray(v.relationships));
}

function splitText(text: string, maxChars: number, maxLines = 4): string[] {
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

function personHeadRadius(settings: C4LayoutSettings) {
  return Math.max(28, Math.min(56, settings.nodeTitleSize * 1.55));
}

function titleZoneHeight(titleLines: string[], settings: C4LayoutSettings) {
  return Math.max(settings.nodeTitleSize * 2.05, titleLines.length * (settings.nodeTitleSize + 4) + 14);
}

function databaseCapHeight(titleLines: string[], settings: C4LayoutSettings) {
  return Math.max(42, titleZoneHeight(titleLines, settings) + 14);
}

function measureElement(item: C4ItemInput, shape: C4Shape, type: string, settings: C4LayoutSettings) {
  const meta = item.technology ? `[${type}: ${item.technology}]` : `[${type}]`;
  const idealTitleW = Math.min(500, Math.max(180, item.name.length * settings.nodeTitleSize * 0.55 + 56));
  const idealMetaW = Math.min(500, Math.max(180, meta.length * settings.nodeMetaSize * 0.54 + 56));
  const idealDescW = Math.min(500, Math.max(220, (item.description ?? '').length * settings.nodeBodySize * 0.18 + 120));
  const w = Math.round(Math.max(settings.nodeWidth, Math.min(500, Math.max(idealTitleW, idealMetaW, idealDescW))));
  const maxTitleChars = Math.max(9, Math.floor((w - 48) / (settings.nodeTitleSize * 0.56)));
  const maxDescChars = Math.max(14, Math.floor((w - 48) / (settings.nodeBodySize * 0.5)));
  const titleLines = splitText(item.name, maxTitleChars, 3);
  const descLines = splitText(item.description ?? '', maxDescChars, 5);
  const titleZoneH = titleZoneHeight(titleLines, settings);
  const metaZoneH = Math.max(settings.nodeMetaSize + 12, 24);
  const descZoneH = descLines.length * (settings.nodeBodySize + 5);
  const chromeTop =
    shape === 'person'
      ? personHeadRadius(settings) * 2 + 12
      : shape === 'database'
        ? databaseCapHeight(titleLines, settings)
        : 0;
  const titlePart = shape === 'database' ? 0 : titleZoneH + 12;
  const bottomBreathingRoom = shape === 'database' ? 44 : 30;
  const bodyH = chromeTop + 20 + titlePart + metaZoneH + 16 + descZoneH + bottomBreathingRoom;
  const h = Math.round(Math.max(settings.nodeHeight, bodyH));
  return {
    w,
    h,
    label: { title: titleLines, meta, description: descLines },
  };
}

function systemBoundaryFor(elements: C4Element[], settings: C4LayoutSettings): Bounds {
  const containers = elements.filter((el) => el.lane === 'containers');
  if (containers.length === 0) return { x: 70, y: 285, w: 1120, h: 620 };

  const minX = Math.min(...containers.map((el) => el.x));
  const minY = Math.min(...containers.map((el) => el.y));
  const maxX = Math.max(...containers.map((el) => el.x + el.w));
  const maxY = Math.max(...containers.map((el) => el.y + el.h));
  const padX = Math.max(70, settings.minGapX * 0.65);
  const padTop = Math.max(70, settings.minGapY * 0.65);
  const padBottom = Math.max(96, settings.minGapY * 0.8);

  return {
    x: Math.max(40, minX - padX),
    y: Math.max(240, minY - padTop),
    w: maxX - minX + padX * 2,
    h: maxY - minY + padTop + padBottom,
  };
}

function normalizeElements(doc: C4Document, settings: C4LayoutSettings, overrides: PositionOverrides): C4Element[] {
  const makeLane = (items: C4ItemInput[] | undefined, lane: C4Element['lane'], type: string): C4Element[] =>
    (items ?? []).map((item) => {
      const shape = item.kind ?? (lane === 'people' ? 'person' : lane === 'externalSystems' ? 'system' : 'container');
      const size = measureElement(item, shape, type, settings);
      return { ...item, lane, type, shape, x: 0, y: 0, w: size.w, h: size.h, label: size.label };
    });

  const people = makeLane(doc.people, 'people', 'Person');
  const containers = makeLane(doc.containers, 'containers', 'Container');
  const external = makeLane(doc.externalSystems, 'externalSystems', 'Software System');

  const gapX = Math.max(settings.minGapX, settings.gapX);
  const gapY = Math.max(settings.minGapY, settings.gapY);
  const MARGIN = 100;

  // ── Containers: column-width-aware grid ────────────────────────────────────
  const n = containers.length;
  const cols = n <= 1 ? 1 : Math.max(1, Math.min(3, Math.ceil(Math.sqrt(n * 1.25))));
  const rows = n === 0 ? 0 : Math.ceil(n / cols);
  const rowsList: C4Element[][] = Array.from({ length: rows }, () => []);
  containers.forEach((el, i) => rowsList[Math.floor(i / cols)].push(el));

  // Exact per-column max widths and per-row max heights
  const colWidths = Array.from({ length: cols }, (_, c) =>
    Math.max(settings.nodeWidth, ...rowsList.flatMap((row) => (row[c] ? [row[c].w] : [])))
  );
  const rowHeights = rowsList.map((row) =>
    Math.max(settings.nodeHeight, ...row.map((el) => el.h))
  );

  // People lane needs vertical space above boundary padding
  const maxPeopleH = people.length > 0 ? Math.max(...people.map((p) => p.h)) : 0;

  const bPadX = Math.max(80, gapX * 0.8);
  const bPadTop = Math.max(70, gapY * 0.65);
  const bPadBottom = Math.max(90, gapY * 0.8);

  const containerStartX = MARGIN + bPadX;
  const containerStartY = MARGIN + (people.length > 0 ? maxPeopleH + gapY : 0) + bPadTop;

  // Cumulative col/row offsets
  const colStartX: number[] = colWidths.reduce<number[]>((acc, _w, i) => {
    acc.push(i === 0 ? containerStartX : acc[i - 1] + colWidths[i - 1] + gapX);
    return acc;
  }, []);
  const rowStartY: number[] = rowHeights.reduce<number[]>((acc, _h, i) => {
    acc.push(i === 0 ? containerStartY : acc[i - 1] + rowHeights[i - 1] + gapY);
    return acc;
  }, []);

  rowsList.forEach((row, ri) => {
    row.forEach((el, ci) => {
      el.x = colStartX[ci] + Math.floor((colWidths[ci] - el.w) / 2);
      el.y = rowStartY[ri] + Math.floor((rowHeights[ri] - el.h) / 2);
    });
  });

  // ── System boundary ─────────────────────────────────────────────────────────
  const boundary: Bounds = n > 0
    ? systemBoundaryFor(containers, settings)
    : {
        x: containerStartX - bPadX,
        y: containerStartY - bPadTop,
        w: Math.max(600, colWidths.reduce((s, w) => s + w, 0) + gapX * Math.max(0, cols - 1) + bPadX * 2),
        h: Math.max(400, rowHeights.reduce((s, h) => s + h, 0) + gapY * Math.max(0, rows - 1) + bPadTop + bPadBottom),
      };

  // ── People above boundary, centered ─────────────────────────────────────────
  if (people.length > 0) {
    const totalPeopleW = people.reduce((s, p) => s + p.w, 0);
    const pGap = people.length > 1
      ? Math.max(gapX / 2, (boundary.w - totalPeopleW) / (people.length - 1))
      : 0;
    const pStartX = people.length === 1
      ? boundary.x + (boundary.w - people[0].w) / 2
      : boundary.x;
    const pY = Math.max(MARGIN / 2, boundary.y - gapY - maxPeopleH);
    let px = pStartX;
    people.forEach((p) => {
      p.x = px;
      p.y = pY + Math.floor((maxPeopleH - p.h) / 2);
      px += p.w + pGap;
    });
  }

  // ── External systems to the right, vertically centered ─────────────────────
  if (external.length > 0) {
    const extX = boundary.x + boundary.w + gapX;
    const totalExtH = external.reduce((s, e) => s + e.h, 0) + gapY * Math.max(0, external.length - 1);
    let ey = boundary.y + Math.max(0, Math.floor((boundary.h - totalExtH) / 2));
    external.forEach((e) => {
      e.x = extX;
      e.y = ey;
      ey += e.h + gapY;
    });
  }

  return [...people, ...containers, ...external].map((el) =>
    overrides[el.id] ? { ...el, ...overrides[el.id] } : el
  );
}

function centerOf(el: C4Element) {
  return { x: el.x + el.w / 2, y: el.y + el.h / 2 };
}

type AnchorSide = 'top' | 'right' | 'bottom' | 'left';

function anchorPoint(from: C4Element, to: C4Element): { x: number; y: number; side: AnchorSide } {
  const a = centerOf(from);
  const b = centerOf(to);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dx) > Math.abs(dy)) {
    return dx >= 0
      ? { x: from.x + from.w, y: a.y, side: 'right' }
      : { x: from.x, y: a.y, side: 'left' };
  }
  return dy >= 0
    ? { x: a.x, y: from.y + from.h, side: 'bottom' }
    : { x: a.x, y: from.y, side: 'top' };
}

function sideVector(side: AnchorSide): { x: number; y: number } {
  switch (side) {
    case 'top': return { x: 0, y: -1 };
    case 'right': return { x: 1, y: 0 };
    case 'bottom': return { x: 0, y: 1 };
    case 'left': return { x: -1, y: 0 };
    default: return { x: 0, y: 0 };
  }
}

function projectOut(point: { x: number; y: number; side: AnchorSide }, distance: number): { x: number; y: number } {
  const dir = sideVector(point.side);
  return {
    x: point.x + dir.x * distance,
    y: point.y + dir.y * distance,
  };
}

function segmentHitsRect(a: { x: number; y: number }, b: { x: number; y: number }, el: C4Element, pad: number) {
  const rx1 = el.x - pad;
  const ry1 = el.y - pad;
  const rx2 = el.x + el.w + pad;
  const ry2 = el.y + el.h + pad;
  if (a.y === b.y) {
    const sx1 = Math.min(a.x, b.x);
    const sx2 = Math.max(a.x, b.x);
    return a.y >= ry1 && a.y <= ry2 && sx2 >= rx1 && sx1 <= rx2;
  }
  if (a.x === b.x) {
    const sy1 = Math.min(a.y, b.y);
    const sy2 = Math.max(a.y, b.y);
    return a.x >= rx1 && a.x <= rx2 && sy2 >= ry1 && sy1 <= ry2;
  }
  return false;
}

function routeCollisionCount(points: { x: number; y: number }[], obstacles: C4Element[], pad: number) {
  let count = 0;
  for (let i = 1; i < points.length; i++) {
    for (const obstacle of obstacles) {
      if (segmentHitsRect(points[i - 1], points[i], obstacle, pad)) count += 1;
    }
  }
  return count;
}

function routeLength(points: { x: number; y: number }[]) {
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    len += Math.abs(points[i].x - points[i - 1].x) + Math.abs(points[i].y - points[i - 1].y);
  }
  return len;
}

function cleanRoute(points: { x: number; y: number }[]) {
  const cleaned: { x: number; y: number }[] = [];
  for (const point of points) {
    const prev = cleaned[cleaned.length - 1];
    if (!prev || prev.x !== point.x || prev.y !== point.y) cleaned.push(point);
  }
  return cleaned.filter((point, index, arr) => {
    if (index === 0 || index === arr.length - 1) return true;
    const a = arr[index - 1];
    const b = arr[index + 1];
    return !(a.x === point.x && point.x === b.x) && !(a.y === point.y && point.y === b.y);
  });
}

function sortedUnique(values: number[]) {
  return Array.from(new Set(values.map((value) => Math.round(value)))).sort((a, b) => a - b);
}

function gridRoute(
  start: { x: number; y: number; side: AnchorSide },
  end: { x: number; y: number; side: AnchorSide },
  obstacles: C4Element[],
  settings: C4LayoutSettings,
  lane: number
) {
  const pad = Math.max(32, Math.min(settings.minGapX, settings.minGapY) / 2);
  const xs = sortedUnique([
    start.x,
    end.x,
    (start.x + end.x) / 2 + lane,
    ...obstacles.flatMap((el) => [el.x - pad, el.x + el.w + pad, el.x + el.w / 2]),
  ]);
  const ys = sortedUnique([
    start.y,
    end.y,
    (start.y + end.y) / 2 + lane,
    ...obstacles.flatMap((el) => [el.y - pad, el.y + el.h + pad, el.y + el.h / 2]),
  ]);
  const points = xs.flatMap((x) => ys.map((y) => ({ x, y })));
  const key = (x: number, y: number, dir: string) => `${x},${y},${dir}`;
  const pointKey = (x: number, y: number) => `${x},${y}`;
  const byPoint = new Map(points.map((point) => [pointKey(point.x, point.y), point]));
  const startPoint = byPoint.get(pointKey(Math.round(start.x), Math.round(start.y))) ?? { x: Math.round(start.x), y: Math.round(start.y) };
  const endPoint = byPoint.get(pointKey(Math.round(end.x), Math.round(end.y))) ?? { x: Math.round(end.x), y: Math.round(end.y) };
  const startState = key(startPoint.x, startPoint.y, 'none');
  const endPrefix = `${endPoint.x},${endPoint.y},`;
  const distances = new Map<string, number>([[startState, 0]]);
  const previous = new Map<string, string>();
  const queue = [{ state: startState, cost: 0 }];

  const neighborsFor = (point: { x: number; y: number }) => {
    const row = xs.map((x) => ({ x, y: point.y }));
    const col = ys.map((y) => ({ x: point.x, y }));
    return [...row, ...col].filter((candidate) => candidate.x !== point.x || candidate.y !== point.y);
  };

  while (queue.length) {
    queue.sort((a, b) => a.cost - b.cost);
    const current = queue.shift();
    if (!current) break;
    if (current.cost !== distances.get(current.state)) continue;
    if (current.state.startsWith(endPrefix)) {
      const route: { x: number; y: number }[] = [];
      let cursor: string | undefined = current.state;
      while (cursor) {
        const [x, y] = cursor.split(',');
        route.push({ x: Number(x), y: Number(y) });
        cursor = previous.get(cursor);
      }
      return cleanRoute(route.reverse());
    }

    const [xRaw, yRaw, dir] = current.state.split(',');
    const point = { x: Number(xRaw), y: Number(yRaw) };
    for (const next of neighborsFor(point)) {
      if (routeCollisionCount([point, next], obstacles, pad) > 0) continue;
      const nextDir = next.x === point.x ? 'v' : 'h';
      const bendCost = dir !== 'none' && dir !== nextDir ? 900 : 0;
      const laneCost = Math.abs(lane) * 0.15;
      const cost = current.cost + Math.abs(next.x - point.x) + Math.abs(next.y - point.y) + bendCost + laneCost;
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

function longestSegmentLabel(points: { x: number; y: number }[], index: number, relationSize: number) {
  let best = { a: points[0], b: points[1] ?? points[0], len: 0 };
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const len = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    if (len > best.len) best = { a, b, len };
  }
  const horizontal = best.a.y === best.b.y;
  const lane = ((index % 5) - 2) * (relationSize + 8);
  return {
    x: (best.a.x + best.b.x) / 2 + (horizontal ? 0 : lane * 0.8),
    y: (best.a.y + best.b.y) / 2 + (horizontal ? lane * 0.8 : 0),
  };
}

function labelTop(cy: number, relationSize: number) {
  return cy - relationSize - 12;
}

function labelRect(cx: number, cy: number, width: number, height: number, relationSize: number) {
  return {
    x: cx - width / 2,
    y: labelTop(cy, relationSize),
    w: width,
    h: height,
  };
}

function rectsIntersect(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number }
) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function labelCollisionCount(
  center: { x: number; y: number },
  labelW: number,
  labelH: number,
  relationSize: number,
  elements: C4Element[]
) {
  const hitbox = labelRect(center.x, center.y, labelW, labelH, relationSize);
  let count = 0;
  for (const element of elements) {
    const box = { x: element.x - 8, y: element.y - 8, w: element.w + 16, h: element.h + 16 };
    if (rectsIntersect(hitbox, box)) count += 1;
  }
  return count;
}

function resolveLabelPosition(
  routePoints: { x: number; y: number }[],
  base: { x: number; y: number },
  relationSize: number,
  labelW: number,
  labelH: number,
  elements: C4Element[]
) {
  const shift = Math.max(18, relationSize + 6);
  const candidates: { x: number; y: number }[] = [
    base,
    { x: base.x + shift, y: base.y },
    { x: base.x - shift, y: base.y },
    { x: base.x, y: base.y + shift },
    { x: base.x, y: base.y - shift },
    { x: base.x + shift, y: base.y + shift },
    { x: base.x + shift, y: base.y - shift },
    { x: base.x - shift, y: base.y + shift },
    { x: base.x - shift, y: base.y - shift },
  ];

  for (let i = 1; i < routePoints.length; i++) {
    const a = routePoints[i - 1];
    const b = routePoints[i];
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (a.y === b.y) {
      candidates.push({ x: mid.x, y: mid.y - shift });
      candidates.push({ x: mid.x, y: mid.y + shift });
    } else if (a.x === b.x) {
      candidates.push({ x: mid.x - shift, y: mid.y });
      candidates.push({ x: mid.x + shift, y: mid.y });
    }
  }

  const ranked = candidates
    .map((candidate) => ({
      candidate,
      collision: labelCollisionCount(candidate, labelW, labelH, relationSize, elements),
      distance: Math.abs(candidate.x - base.x) + Math.abs(candidate.y - base.y),
    }))
    .sort((a, b) => (a.collision - b.collision) || (a.distance - b.distance));

  return ranked[0]?.candidate ?? base;
}

function orthogonalRoute(from: C4Element, to: C4Element, offset: number, index: number, elements: C4Element[], settings: C4LayoutSettings) {
  const p1 = anchorPoint(from, to);
  const p2 = anchorPoint(to, from);
  const lane = offset + ((index % 5) - 2) * Math.max(14, settings.relationSize * 0.8);
  const obstacles = elements.filter((element) => element.id !== from.id && element.id !== to.id);
  const out = Math.max(42, Math.min(110, Math.max(settings.minGapX, settings.minGapY) * 0.75));
  const startOut = projectOut(p1, out);
  const endOut = projectOut(p2, out);
  const routeStart = { x: startOut.x, y: startOut.y, side: p1.side };
  const routeEnd = { x: endOut.x, y: endOut.y, side: p2.side };
  const midX = (routeStart.x + routeEnd.x) / 2 + lane;
  const midY = (routeStart.y + routeEnd.y) / 2 + lane;
  const grid = gridRoute(routeStart, routeEnd, obstacles, settings, lane);
  const candidates = [
    ...(grid ? [grid] : []),
    cleanRoute([{ x: routeStart.x, y: routeStart.y }, { x: routeEnd.x, y: routeStart.y }, { x: routeEnd.x, y: routeEnd.y }]),
    cleanRoute([{ x: routeStart.x, y: routeStart.y }, { x: routeStart.x, y: routeEnd.y }, { x: routeEnd.x, y: routeEnd.y }]),
    cleanRoute([{ x: routeStart.x, y: routeStart.y }, { x: midX, y: routeStart.y }, { x: midX, y: routeEnd.y }, { x: routeEnd.x, y: routeEnd.y }]),
    cleanRoute([{ x: routeStart.x, y: routeStart.y }, { x: routeStart.x, y: midY }, { x: routeEnd.x, y: midY }, { x: routeEnd.x, y: routeEnd.y }]),
  ];
  const pad = Math.max(32, Math.min(settings.minGapX, settings.minGapY) / 2);
  const inner = candidates
    .map((points) => ({
      points,
      score: routeCollisionCount(points, obstacles, pad) * 100000 + (points.length - 2) * 900 + routeLength(points),
    }))
    .sort((a, b) => a.score - b.score)[0].points;
  const routed = cleanRoute([{ x: p1.x, y: p1.y }, ...inner, { x: p2.x, y: p2.y }]);
  const d = routed.map((point, pointIndex) => `${pointIndex === 0 ? 'M' : 'L'} ${point.x} ${point.y}`).join(' ');
  return { d, points: routed, label: longestSegmentLabel(routed, index, settings.relationSize) };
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

const EXPORT_PAD = 52;
const EXPORT_SCALE = 2;

/**
 * Computes the actual bounding box of the diagram content in diagram coordinates
 * (local space of .c4-diagram-content, before pan/zoom transform).
 * Falls back to a generous default when getBBox is unavailable.
 */
function getDiagramBBox(svg: SVGSVGElement): { x: number; y: number; w: number; h: number } {
  const group = svg.querySelector('.c4-diagram-content') as SVGGElement | null;
  if (group) {
    try {
      const b = group.getBBox();
      if (b.width > 0 && b.height > 0) {
        return { x: b.x, y: b.y, w: b.width, h: b.height };
      }
    } catch {
      // getBBox may throw if element is not rendered
    }
  }
  return { x: 0, y: 0, w: CANVAS_W, h: CANVAS_H };
}

function buildExportSvg(svg: SVGSVGElement): SVGSVGElement {
  const sourceDefs = svg.querySelector('defs')?.cloneNode(true) as SVGDefsElement | null;
  const contentGroup = svg.querySelector('.c4-diagram-content') as SVGGElement | null;

  const { x, y, w, h } = getDiagramBBox(svg);
  const vx = Math.floor(x - EXPORT_PAD);
  const vy = Math.floor(y - EXPORT_PAD);
  const vw = Math.ceil(w + EXPORT_PAD * 2);
  const vh = Math.ceil(h + EXPORT_PAD * 2);

  const exportSvgEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  exportSvgEl.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  exportSvgEl.setAttribute('width', String(vw));
  exportSvgEl.setAttribute('height', String(vh));
  exportSvgEl.setAttribute('viewBox', `${vx} ${vy} ${vw} ${vh}`);

  if (sourceDefs) exportSvgEl.appendChild(sourceDefs);

  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  bg.setAttribute('x', String(vx));
  bg.setAttribute('y', String(vy));
  bg.setAttribute('width', String(vw));
  bg.setAttribute('height', String(vh));
  bg.setAttribute('fill', '#eef2f7');
  exportSvgEl.appendChild(bg);

  if (contentGroup) {
    const content = contentGroup.cloneNode(true) as SVGGElement;
    content.removeAttribute('transform');
    exportSvgEl.appendChild(content);
  }

  return exportSvgEl;
}

function exportSvg(svg: SVGSVGElement): void {
  const exportEl = buildExportSvg(svg);
  const source = new XMLSerializer().serializeToString(exportEl);
  downloadBlob(new Blob([source], { type: 'image/svg+xml;charset=utf-8' }), 'c4-architecture.svg');
}

function exportPng(svg: SVGSVGElement): void {
  const exportEl = buildExportSvg(svg);
  const vw = Number(exportEl.getAttribute('width'));
  const vh = Number(exportEl.getAttribute('height'));
  const source = new XMLSerializer().serializeToString(exportEl);
  const url = URL.createObjectURL(new Blob([source], { type: 'image/svg+xml;charset=utf-8' }));
  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = vw * EXPORT_SCALE;
    canvas.height = vh * EXPORT_SCALE;
    const ctx = canvas.getContext('2d');
    if (!ctx) { URL.revokeObjectURL(url); return; }
    ctx.fillStyle = '#eef2f7';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(url);
    canvas.toBlob((blob) => {
      if (blob) downloadBlob(blob, 'c4-architecture.png');
    }, 'image/png');
  };
  img.onerror = () => URL.revokeObjectURL(url);
  img.src = url;
}

interface C4DiagramProps {
  doc: C4Document;
  settings: C4LayoutSettings;
  elements: C4Element[];
  relationOffsets: RelationOffsets;
  relationLabelOffsets: RelationLabelOffsets;
  selectedElementId: string;
  selectedRelationKey: string;
  svgRef: RefObject<SVGSVGElement | null>;
  viewTransform: ViewTransform;
  onSelectElement(id: string): void;
  onSelectRelation(key: string): void;
  onMoveElement(id: string, x: number, y: number): void;
  onMoveRelationLabel(key: string, dx: number, dy: number): void;
  onBeginPan(event: ReactMouseEvent<SVGSVGElement>): void;
}

function elementLabel(el: C4Element, settings: C4LayoutSettings, dark = true) {
  const textColor = dark ? '#ffffff' : '#21384f';
  const subColor = dark ? 'rgba(255,255,255,0.92)' : '#49627c';
  const titleLines = el.label.title;
  const descLines = el.label.description;
  const tech = el.label.meta;
  const titleLineH = settings.nodeTitleSize + 4;
  const dbCapH = databaseCapHeight(titleLines, settings);
  const personHeadR = personHeadRadius(settings);
  const bodyTop = el.shape === 'person' ? el.y + personHeadR * 2 + 12 : el.y;
  const titleZoneTop = el.shape === 'database' ? el.y : bodyTop + 18;
  const titleZoneH = el.shape === 'database' ? dbCapH : titleZoneHeight(titleLines, settings);
  const firstTitleY = titleZoneTop + titleZoneH / 2 - ((titleLines.length - 1) * titleLineH) / 2;
  const metaY = titleZoneTop + titleZoneH + settings.nodeMetaSize / 2 + 14;
  const descStartY = metaY + Math.max(28, settings.nodeMetaSize + 12) + settings.nodeBodySize / 2;

  return (
    <g textAnchor="middle" fontFamily="Inter, Arial, sans-serif" pointerEvents="none" clipPath={`url(#clip-${el.id})`}>
      {titleLines.map((line, index) => (
        <text key={`title-${line}-${index}`} x={el.x + el.w / 2} y={firstTitleY + index * titleLineH} fill={textColor} fontSize={settings.nodeTitleSize} fontWeight="800" dominantBaseline="middle">
          {line}
        </text>
      ))}
      <text x={el.x + el.w / 2} y={metaY} fill={subColor} fontSize={settings.nodeMetaSize} fontWeight="700" dominantBaseline="middle">
        {tech}
      </text>
      {descLines.map((line, index) => (
        <text key={`desc-${line}-${index}`} x={el.x + el.w / 2} y={descStartY + index * (settings.nodeBodySize + 5)} fill={textColor} fontSize={settings.nodeBodySize} fontWeight="500" dominantBaseline="middle">
          {line}
        </text>
      ))}
    </g>
  );
}

function C4Node({
  element,
  selected,
  settings,
  onPointerDown,
}: {
  element: C4Element;
  selected: boolean;
  settings: C4LayoutSettings;
  onPointerDown(event: PointerEvent<SVGGElement>): void;
}) {
  const fill = element.color ?? (element.lane === 'externalSystems' ? '#9a9a9a' : '#438fd1');
  const dark = fill !== '#ffffff' && fill !== 'white';
  const stroke = selected ? '#f4a62a' : 'rgba(0,0,0,0.2)';
  const strokeWidth = selected ? 4 : 1.5;

  if (element.shape === 'person') {
    const headR = personHeadRadius(settings);
    const headCy = element.y + headR + 2;
    const bodyY = element.y + headR * 2 + 12;
    return (
      <g className="c4-node" onPointerDown={onPointerDown}>
        <clipPath id={`clip-${element.id}`}>
          <rect x={element.x + 14} y={bodyY + 10} width={element.w - 28} height={element.h - (bodyY - element.y) - 22} rx="26" />
        </clipPath>
        <circle cx={element.x + element.w / 2} cy={headCy} r={headR} fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <rect x={element.x} y={bodyY} width={element.w} height={element.h - bodyY + element.y} rx="34" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        {elementLabel(element, settings, dark)}
      </g>
    );
  }

  if (element.shape === 'database') {
    const capH = databaseCapHeight(element.label.title, settings);
    const capRy = capH / 2;
    const bottomRy = Math.max(22, Math.min(34, capRy * 0.7));
    return (
      <g className="c4-node" onPointerDown={onPointerDown}>
        <clipPath id={`clip-${element.id}`}>
          <rect x={element.x + 16} y={element.y + 6} width={element.w - 32} height={element.h - 26} rx="4" />
        </clipPath>
        <path d={`M ${element.x} ${element.y + capRy} C ${element.x} ${element.y - capRy * 0.15}, ${element.x + element.w} ${element.y - capRy * 0.15}, ${element.x + element.w} ${element.y + capRy} L ${element.x + element.w} ${element.y + element.h - bottomRy} C ${element.x + element.w} ${element.y + element.h + bottomRy * 0.55}, ${element.x} ${element.y + element.h + bottomRy * 0.55}, ${element.x} ${element.y + element.h - bottomRy} Z`} fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <ellipse cx={element.x + element.w / 2} cy={element.y + capRy} rx={element.w / 2} ry={capRy} fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        {elementLabel(element, settings, dark)}
      </g>
    );
  }

  return (
    <g className="c4-node" onPointerDown={onPointerDown}>
      <clipPath id={`clip-${element.id}`}>
        <rect x={element.x + 16} y={element.y + 14} width={element.w - 32} height={element.h - 28} rx={element.shape === 'container' ? 6 : 1} />
      </clipPath>
      <rect x={element.x} y={element.y} width={element.w} height={element.h} rx={element.shape === 'container' ? 8 : 1} fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
      {element.shape === 'container' && (
        <rect x={element.x + 12} y={element.y + 10} width={element.w - 24} height={element.h - 20} rx="4" fill="rgba(255,255,255,0.08)" pointerEvents="none" />
      )}
      {elementLabel(element, settings, dark)}
    </g>
  );
}

function C4RelationshipLine({
  rel,
  relKey,
  elementsById,
  elements,
  settings,
  offset,
  labelOffset,
  selected,
  index,
  onSelect,
  onLabelPointerDown,
}: {
  rel: C4Relationship;
  relKey: string;
  elementsById: Map<string, C4Element>;
  elements: C4Element[];
  settings: C4LayoutSettings;
  offset: number;
  labelOffset?: { dx: number; dy: number };
  selected: boolean;
  index: number;
  onSelect(): void;
  onLabelPointerDown(event: PointerEvent<SVGGElement>, anchor: { x: number; y: number }): void;
}) {
  const from = elementsById.get(rel.from);
  const to = elementsById.get(rel.to);
  if (!from || !to) return null;

  const route = orthogonalRoute(from, to, offset, index, elements, settings);
  const lines = splitText(rel.label, 26, 3);
  const stroke = selected ? '#f4a62a' : '#777';
  const techSize = Math.max(10, settings.relationSize - 3);
  const labelWidth = Math.max(
    80,
    ...lines.map((line) => line.length * settings.relationSize * 0.55),
    (rel.technology?.length ?? 0) * techSize * 0.55
  ) + 18;
  const labelHeight =
    lines.length * (settings.relationSize + 2) +
    (rel.technology ? techSize + 4 : 0) +
    10;
  const autoLabel = resolveLabelPosition(route.points, route.label, settings.relationSize, labelWidth, labelHeight, elements);
  const cx = autoLabel.x + (labelOffset?.dx ?? 0);
  const cy = autoLabel.y + (labelOffset?.dy ?? 0);

  return (
    <g className="c4-relation" onClick={onSelect}>
      <path d={route.d} fill="none" stroke={stroke} strokeWidth={settings.arrowStroke} strokeDasharray="14 12" markerEnd="url(#c4-arrow)" />
      <g
        textAnchor="middle"
        fontFamily="Inter, Arial, sans-serif"
        onPointerDown={(event) => onLabelPointerDown(event, autoLabel)}
        style={{ cursor: 'grab' }}
      >
        <rect
          x={cx - labelWidth / 2}
          y={labelTop(cy, settings.relationSize)}
          width={labelWidth}
          height={labelHeight}
          rx="4"
          fill="#eef2f7"
          opacity="0.94"
        />
        {lines.map((line, index) => (
          <text key={`${relKey}-${line}-${index}`} x={cx} y={cy - 7 + index * (settings.relationSize + 2)} fill={stroke} fontSize={settings.relationSize} fontWeight="800">
            {line}
          </text>
        ))}
        {rel.technology && (
          <text x={cx} y={cy - 7 + lines.length * (settings.relationSize + 2)} fill={stroke} fontSize={Math.max(10, settings.relationSize - 3)} fontWeight="600">
            [{rel.technology}]
          </text>
        )}
      </g>
    </g>
  );
}

function C4Diagram(props: C4DiagramProps) {
  const {
    doc,
    settings,
    elements,
    relationOffsets,
    relationLabelOffsets,
    selectedElementId,
    selectedRelationKey,
    svgRef,
    viewTransform,
    onSelectElement,
    onSelectRelation,
    onMoveElement,
    onMoveRelationLabel,
    onBeginPan,
  } = props;
  const elementsById = useMemo(() => new Map(elements.map((el) => [el.id, el])), [elements]);
  const dragRef = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const labelDragRef = useRef<{ key: string; mx0: number; my0: number; ox0: number; oy0: number } | null>(null);
  const boundary = systemBoundaryFor(elements, settings);

  const handlePointerMove = (event: PointerEvent<SVGSVGElement>) => {
    if (dragRef.current && svgRef.current) {
      const point = getSvgPoint(svgRef.current, event.clientX, event.clientY);
      const diagramPoint = {
        x: (point.x - viewTransform.x) / viewTransform.scale,
        y: (point.y - viewTransform.y) / viewTransform.scale,
      };
      onMoveElement(dragRef.current.id, diagramPoint.x - dragRef.current.dx, diagramPoint.y - dragRef.current.dy);
      return;
    }

    if (labelDragRef.current) {
      const dx = (event.clientX - labelDragRef.current.mx0) / viewTransform.scale;
      const dy = (event.clientY - labelDragRef.current.my0) / viewTransform.scale;
      onMoveRelationLabel(
        labelDragRef.current.key,
        Math.round(labelDragRef.current.ox0 + dx),
        Math.round(labelDragRef.current.oy0 + dy)
      );
    }
  };

  const handlePointerUp = (event: PointerEvent<SVGSVGElement>) => {
    dragRef.current = null;
    labelDragRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };

  return (
    <svg
      ref={svgRef}
      className="c4-svg"
      role="img"
      aria-label={doc.title}
      onMouseDown={onBeginPan}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerUp}
    >
      <defs>
        <marker id="c4-arrow" markerWidth="12" markerHeight="12" refX="10" refY="6" orient="auto" markerUnits="strokeWidth">
          <path d="M 0 0 L 12 6 L 0 12 z" fill="#777" />
        </marker>
        <pattern id="c4-grid" width="24" height="24" patternUnits="userSpaceOnUse">
          <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#d8e4f0" strokeWidth="0.5" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="#eef2f7" />
      <rect width="100%" height="100%" fill="url(#c4-grid)" />
      <g className="c4-diagram-content" transform={`translate(${viewTransform.x},${viewTransform.y}) scale(${viewTransform.scale})`}>
        <rect x={boundary.x} y={boundary.y} width={boundary.w} height={boundary.h} fill="none" stroke="#555" strokeWidth="1.5" strokeDasharray="12 14" />
        <text x={boundary.x + 8} y={boundary.y + boundary.h - 30} fill="#333" fontSize="18" fontWeight="800">
          {doc.system.name}
        </text>
        {doc.system.type && (
          <text x={boundary.x + 8} y={boundary.y + boundary.h - 10} fill="#555" fontSize="14">
            [{doc.system.type}]
          </text>
        )}
        {doc.relationships.map((rel, index) => {
          const key = relationKey(rel, index);
          return (
            <C4RelationshipLine
              key={key}
              rel={rel}
              relKey={key}
              elementsById={elementsById}
              elements={elements}
              settings={settings}
              offset={relationOffsets[key] ?? 0}
              labelOffset={relationLabelOffsets[key]}
              selected={selectedRelationKey === key}
              index={index}
              onSelect={() => onSelectRelation(key)}
              onLabelPointerDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onSelectRelation(key);
                const currentOffset = relationLabelOffsets[key] ?? { dx: 0, dy: 0 };
                labelDragRef.current = {
                  key,
                  mx0: event.clientX,
                  my0: event.clientY,
                  ox0: currentOffset.dx,
                  oy0: currentOffset.dy,
                };
                event.currentTarget.ownerSVGElement?.setPointerCapture(event.pointerId);
              }}
            />
          );
        })}
        {elements.map((element) => (
          <C4Node
            key={element.id}
            element={element}
            selected={selectedElementId === element.id}
            settings={settings}
            onPointerDown={(event) => {
              if (!svgRef.current) return;
              event.preventDefault();
              event.stopPropagation();
              const point = getSvgPoint(svgRef.current, event.clientX, event.clientY);
              const diagramPoint = {
                x: (point.x - viewTransform.x) / viewTransform.scale,
                y: (point.y - viewTransform.y) / viewTransform.scale,
              };
              dragRef.current = { id: element.id, dx: diagramPoint.x - element.x, dy: diagramPoint.y - element.y };
              onSelectElement(element.id);
              event.currentTarget.ownerSVGElement?.setPointerCapture(event.pointerId);
            }}
          />
        ))}
        <g fontFamily="Inter, Arial, sans-serif">
          <text x={boundary.x} y={boundary.y + boundary.h + 52} fontSize={settings.titleSize} fontWeight="900" fill="#111">
            {doc.title}
          </text>
          {doc.description && (
            <text x={boundary.x} y={boundary.y + boundary.h + 80} fontSize="16" fill="#777">
              {doc.description}
            </text>
          )}
        </g>
      </g>
      <g className="c4-export-ignore">
        <rect x="100%" y="100%" width="0" height="0" fill="none" />
      </g>
    </svg>
  );
}

// ─── Instruction modal ────────────────────────────────────────────────────────
const AI_PROMPT = `Ты эксперт по архитектуре ПО. Сгенерируй JSON для C4-диаграммы контейнеров для моего проекта.

Используй строго эту структуру (координаты НЕ нужны):

{
  "title": "Название диаграммы",
  "description": "Краткое описание",
  "system": {
    "id": "main",
    "name": "Название системы",
    "type": "Software System"
  },
  "people": [
    {
      "id": "user",
      "name": "Пользователь",
      "description": "Что делает пользователь",
      "kind": "person",
      "color": "#124f86"
    }
  ],
  "containers": [
    {
      "id": "webapp",
      "name": "Веб-приложение",
      "technology": "React, TypeScript",
      "description": "Что делает этот контейнер",
      "kind": "container",
      "color": "#438fd1"
    },
    {
      "id": "db",
      "name": "База данных",
      "technology": "PostgreSQL",
      "description": "Что хранит",
      "kind": "database",
      "color": "#438fd1"
    }
  ],
  "externalSystems": [
    {
      "id": "ext_api",
      "name": "Внешний сервис",
      "description": "Описание внешней системы",
      "kind": "system",
      "color": "#9a9a9a"
    }
  ],
  "relationships": [
    {
      "from": "user",
      "to": "webapp",
      "label": "Использует",
      "technology": "HTTPS"
    },
    {
      "from": "webapp",
      "to": "db",
      "label": "Читает и записывает",
      "technology": "SQL"
    }
  ]
}

Правила нотации:
- Это C4 Container diagram, не ERD, не UML class diagram и не sequence diagram.
- people — только люди/роли/внешние пользователи.
- containers — разворачиваемые или исполняемые части системы: web app, API, service, worker, mobile app, database.
- database используй для хранилищ, кэшей, индексов, object storage и очередей, если они важны как отдельный контейнер.
- externalSystems — системы вне границы главной системы.
- relationships должны быть направленными и подписанными глаголом: "Вызывает", "Читает", "Публикует событие", "Отправляет письмо".
- technology у связи — протокол или формат: HTTPS, REST/JSON, GraphQL, SQL, AMQP, SMTP.
- Не добавляй классы, методы, таблицы БД, поля сущностей и внутренние функции.

Описание проекта: [ВСТАВЬ ОПИСАНИЕ СВОЕГО ПРОЕКТА]`;

function InstructionModal({ onClose }: { onClose: () => void }) {
  const [copied, setCopied] = useState(false);

  const copyPrompt = () => {
    navigator.clipboard.writeText(AI_PROMPT).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  return (
    <div className="c4-modal-overlay" onClick={onClose}>
      <div className="c4-modal" onClick={(e) => e.stopPropagation()}>
        <div className="c4-modal-header">
          <h2 className="c4-modal-title">Инструкция: C4 Architecture</h2>
          <button type="button" className="c4-modal-close" onClick={onClose}>×</button>
        </div>
        <div className="c4-modal-body">

          <section className="c4-instr-section">
            <h3 className="c4-instr-h3">Как пользоваться</h3>
            <ol className="c4-instr-steps">
              <li><strong>Скопируй промпт</strong> ниже и вставь в ChatGPT, Claude, Gemini или любой другой ИИ.</li>
              <li><strong>Добавь описание проекта</strong> вместо <code>[ВСТАВЬ ОПИСАНИЕ]</code>.</li>
              <li><strong>Скопируй JSON</strong> из ответа ИИ в поле слева — диаграмма строится автоматически.</li>
              <li>Блоки можно <strong>перетаскивать</strong>. Подписи стрелок тоже перетаскиваются.</li>
              <li>Кнопка <strong>Автосетка</strong> сбрасывает ручные позиции.</li>
            </ol>
          </section>

          <section className="c4-instr-section">
            <div className="c4-instr-section-header">
              <h3 className="c4-instr-h3">Промпт для ИИ</h3>
              <button type="button" className="btn btn-primary c4-copy-btn" onClick={copyPrompt}>
                {copied ? '✓ Скопировано' : 'Копировать'}
              </button>
            </div>
            <pre className="c4-instr-code">{AI_PROMPT}</pre>
          </section>

          <section className="c4-instr-section">
            <h3 className="c4-instr-h3">Описание полей JSON</h3>
            <table className="c4-instr-table">
              <thead>
                <tr><th>Поле</th><th>Тип / значения</th><th>Назначение</th></tr>
              </thead>
              <tbody>
                <tr><td><code>title</code></td><td>string</td><td>Название диаграммы (отображается под схемой)</td></tr>
                <tr><td><code>description</code></td><td>string</td><td>Подзаголовок / краткое описание</td></tr>
                <tr><td><code>system.id</code></td><td>string</td><td>Уникальный ID системы (служебное)</td></tr>
                <tr><td><code>system.name</code></td><td>string</td><td>Название системы внутри рамки</td></tr>
                <tr><td><code>system.type</code></td><td>string</td><td>Тип системы (напр. «Software System»)</td></tr>
                <tr><td><code>people[].id</code></td><td>string</td><td>Уникальный ID — используется в <code>relationships</code></td></tr>
                <tr><td><code>people[].name</code></td><td>string</td><td>Имя / роль актёра</td></tr>
                <tr><td><code>people[].description</code></td><td>string</td><td>Описание под именем</td></tr>
                <tr><td><code>people[].kind</code></td><td><code>person</code></td><td>Тип фигуры: человек (голова + тело)</td></tr>
                <tr><td><code>containers[].kind</code></td><td><code>container</code> | <code>database</code></td><td><code>container</code> — прямоугольник; <code>database</code> — цилиндр</td></tr>
                <tr><td><code>containers[].technology</code></td><td>string</td><td>Стек технологий (в скобках под именем)</td></tr>
                <tr><td><code>externalSystems[].kind</code></td><td><code>system</code></td><td>Внешняя система (квадрат, обычно серый)</td></tr>
                <tr><td><code>*.color</code></td><td>#rrggbb</td><td>Цвет фигуры: <code>#438fd1</code> синий, <code>#9a9a9a</code> серый, <code>#124f86</code> тёмно-синий</td></tr>
                <tr><td><code>relationships[].from/to</code></td><td>id</td><td>ID источника и цели стрелки</td></tr>
                <tr><td><code>relationships[].label</code></td><td>string</td><td>Подпись стрелки</td></tr>
                <tr><td><code>relationships[].technology</code></td><td>string?</td><td>Протокол / технология (необязательно)</td></tr>
              </tbody>
            </table>
          </section>

          <section className="c4-instr-section">
            <h3 className="c4-instr-h3">Нотация C4 Container</h3>
            <ol className="c4-instr-steps">
              <li><strong>C4</strong> описывает архитектуру на разных уровнях. Этот редактор строит уровень <strong>Container diagram</strong>: приложения, сервисы, базы данных и внешние системы.</li>
              <li><strong>Software System</strong>: главный продукт или система, внутри рамки которой находятся контейнеры. Это не обязательно один репозиторий.</li>
              <li><strong>Person</strong>: человек, роль или внешний пользователь системы. Не помещай внутренние сервисы в <code>people</code>.</li>
              <li><strong>Container</strong>: исполняемый или разворачиваемый блок: web app, mobile app, API, backend service, worker, queue consumer.</li>
              <li><strong>Database</strong>: контейнер-хранилище: PostgreSQL, Redis, S3 bucket, search index, object storage. В C4 база данных тоже считается контейнером.</li>
              <li><strong>External System</strong>: система за границей рассматриваемой системы: платёжный провайдер, почта, CRM, auth provider, legacy mainframe.</li>
              <li><strong>Relationship</strong>: направленное взаимодействие. Подпись должна отвечать на вопрос “что делает источник с целью”.</li>
              <li><strong>Technology</strong>: протокол, формат или стек: HTTPS, REST/JSON, GraphQL, SQL, AMQP, SMTP, OAuth2.</li>
              <li><strong>Граница системы</strong>: контейнеры внутри рамки принадлежат системе; внешние системы остаются снаружи и обычно серые.</li>
              <li><strong>Уровень детализации</strong>: не добавляй классы, таблицы, методы и внутренние функции — это ниже уровня Container diagram.</li>
              <li><strong>Хорошая диаграмма</strong>: показывает пользователей, основные deployable units, ключевые хранилища, внешние зависимости и самые важные потоки данных.</li>
              <li><strong>Плохая диаграмма</strong>: смешивает C4 с ERD/UML, показывает каждую функцию или рисует несуществующие связи “для красоты”.</li>
            </ol>
          </section>

        </div>
      </div>
    </div>
  );
}

export default function C4ArchitecturePage() {
  const [jsonText, setJsonText] = useState(SAMPLE_JSON);
  const [settings, setSettings] = useState<C4LayoutSettings>(DEFAULT_SETTINGS);
  const [positionOverrides, setPositionOverrides] = useState<PositionOverrides>({});
  const [relationOffsets, setRelationOffsets] = useState<RelationOffsets>({});
  const [relationLabelOffsets, setRelationLabelOffsets] = useState<RelationLabelOffsets>({});
  const [showInstructions, setShowInstructions] = useState(false);
  const [selectedElementId, setSelectedElementId] = useState('customer');
  const [selectedRelationKey, setSelectedRelationKey] = useState('');
  const [vt, setVt] = useState<ViewTransform>({ x: 24, y: 24, scale: 0.48 });
  const [panDrag, setPanDrag] = useState<{ mx0: number; my0: number; px0: number; py0: number } | null>(null);
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [leftWidth, setLeftWidth] = useState(360);
  const [rightWidth, setRightWidth] = useState(340);
  const [sidebarResize, setSidebarResize] = useState<{
    side: SidebarResize;
    mx0: number;
    width0: number;
  } | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const canvasRef = useRef<HTMLElement | null>(null);

  const parsed = useMemo(() => {
    try {
      const value = JSON.parse(jsonText);
      if (!isC4Document(value)) {
        return { doc: null, error: 'JSON должен содержать system и relationships. Координаты не нужны.' };
      }
      return { doc: value, error: '' };
    } catch (error) {
      return { doc: null, error: error instanceof Error ? error.message : 'Некорректный JSON.' };
    }
  }, [jsonText]);

  const elements = useMemo(
    () => (parsed.doc ? normalizeElements(parsed.doc, settings, positionOverrides) : []),
    [parsed.doc, settings, positionOverrides]
  );
  const selectedElement = elements.find((element) => element.id === selectedElementId) ?? elements[0];
  const selectedRelationIndex = parsed.doc?.relationships.findIndex((rel, index) => relationKey(rel, index) === selectedRelationKey) ?? -1;
  const selectedRelation = selectedRelationIndex >= 0 && parsed.doc ? parsed.doc.relationships[selectedRelationIndex] : null;

  const setSetting = (key: keyof C4LayoutSettings, value: number) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
  };

  const mutateDoc = (updater: (doc: C4Document) => void) => {
    if (!parsed.doc) return;
    const next = JSON.parse(JSON.stringify(parsed.doc)) as C4Document;
    updater(next);
    setJsonText(JSON.stringify(next, null, 2));
  };

  const updateElement = (id: string, patch: Partial<C4ItemInput>) => {
    mutateDoc((doc) => {
      const groups = [doc.people, doc.containers, doc.externalSystems];
      groups.forEach((group) => {
        const item = group?.find((candidate) => candidate.id === id);
        if (item) Object.assign(item, patch);
      });
    });
  };

  const updateRelation = (index: number, patch: Partial<C4Relationship>) => {
    mutateDoc((doc) => {
      Object.assign(doc.relationships[index], patch);
    });
  };

  const handleMoveElement = (id: string, x: number, y: number) => {
    setPositionOverrides((prev) => ({ ...prev, [id]: { x: Math.round(x), y: Math.round(y) } }));
  };

  const handleMoveRelationLabel = (key: string, dx: number, dy: number) => {
    setRelationLabelOffsets((prev) => ({ ...prev, [key]: { dx, dy } }));
  };

  const fitToScreen = useCallback(() => {
    const container = canvasRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const scale = Math.min((rect.width - 80) / CANVAS_W, (rect.height - 80) / CANVAS_H, 2);
    setVt({
      x: (rect.width - CANVAS_W * scale) / 2,
      y: (rect.height - CANVAS_H * scale) / 2,
      scale,
    });
  }, []);

  const handleBeginPan = useCallback((event: ReactMouseEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    const target = event.target as Element | null;
    if (target?.closest?.('.c4-node, .c4-relation')) return;
    setSelectedElementId('');
    setSelectedRelationKey('');
    setPanDrag({ mx0: event.clientX, my0: event.clientY, px0: vt.x, py0: vt.y });
  }, [vt.x, vt.y]);

  useEffect(() => {
    const onMove = (event: MouseEvent) => {
      if (!panDrag) return;
      setVt((prev) => ({
        ...prev,
        x: panDrag.px0 + (event.clientX - panDrag.mx0),
        y: panDrag.py0 + (event.clientY - panDrag.my0),
      }));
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
        return {
          x: mx - (mx - prev.x) * (nextScale / prev.scale),
          y: my - (my - prev.y) * (nextScale / prev.scale),
          scale: nextScale,
        };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  useEffect(() => {
    const onMove = (event: MouseEvent) => {
      if (!sidebarResize) return;
      const delta = event.clientX - sidebarResize.mx0;
      if (sidebarResize.side === 'left') {
        setLeftWidth(Math.max(280, Math.min(560, sidebarResize.width0 + delta)));
      } else {
        setRightWidth(Math.max(280, Math.min(560, sidebarResize.width0 - delta)));
      }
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
      {showInstructions && <InstructionModal onClose={() => setShowInstructions(false)} />}
      {leftOpen ? (
      <aside className="c4-sidebar" style={{ width: leftWidth }}>
        <div
          className="c4-resize-handle c4-resize-handle-left"
          onMouseDown={(event) => {
            event.preventDefault();
            setSidebarResize({ side: 'left', mx0: event.clientX, width0: leftWidth });
          }}
          title="Потяните, чтобы изменить ширину"
        />
        <div className="sidebar-header">
          <div className="app-logo app-logo-c4">
            <svg width="22" height="22" viewBox="0 0 22 22" fill="none">
              <rect x="2" y="3" width="8" height="6" rx="1.5" fill="#2f76b7" />
              <rect x="12" y="3" width="8" height="6" rx="1.5" fill="#769f3f" />
              <rect x="7" y="13" width="8" height="6" rx="1.5" fill="#c06f37" />
            </svg>
          </div>
          <h1 className="app-title">C4 Architecture</h1>
          <button type="button" className="btn btn-secondary c4-instr-btn" onClick={() => setShowInstructions(true)} title="Инструкция">?</button>
          <button type="button" className="sidebar-toggle-btn" onClick={() => setLeftOpen(false)} title="Скрыть левую панель">×</button>
        </div>

        <div className="sidebar-body c4-editor-body">
          <label className="field-label">architecture.json</label>
          <textarea
            className="schema-input c4-json-input"
            value={jsonText}
            onChange={(event) => setJsonText(event.target.value)}
            spellCheck={false}
            placeholder="Вставьте JSON, сгенерированный ИИ..."
          />
          <div className={`schema-status${parsed.error ? ' schema-status--error' : ''}`}>
            {parsed.error || `${elements.length} элементов · ${parsed.doc?.relationships.length ?? 0} связей`}
          </div>

          <div className="btn-row">
            <button type="button" className="btn btn-secondary" onClick={() => setJsonText(SAMPLE_JSON)}>Пример</button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setPositionOverrides({});
                setRelationLabelOffsets({});
              }}
            >
              Автосетка
            </button>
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
            <p>Без координат. Только `system`, `people`, `containers`, `externalSystems` и `relationships`. Раскладка строится автоматически; ручные правки остаются в редакторе.</p>
          </div>
        </div>
      </aside>
      ) : (
        <button type="button" className="c4-rail-toggle c4-rail-toggle-left" onClick={() => setLeftOpen(true)}>JSON</button>
      )}

      <main ref={canvasRef} className="c4-canvas-wrap" style={{ cursor: panDrag ? 'grabbing' : 'default' }}>
        <div className="c4-floating-controls">
          <button type="button" className="btn btn-secondary" onClick={fitToScreen}>Вписать</button>
        </div>
        {parsed.doc ? (
          <div className="c4-stage">
            <C4Diagram
              doc={parsed.doc}
              settings={settings}
              elements={elements}
              relationOffsets={relationOffsets}
              relationLabelOffsets={relationLabelOffsets}
              selectedElementId={selectedElementId}
              selectedRelationKey={selectedRelationKey}
              svgRef={svgRef}
              viewTransform={vt}
              onSelectElement={setSelectedElementId}
              onSelectRelation={setSelectedRelationKey}
              onMoveElement={handleMoveElement}
              onMoveRelationLabel={handleMoveRelationLabel}
              onBeginPan={handleBeginPan}
            />
          </div>
        ) : (
          <div className="canvas-empty-overlay" role="status" aria-live="polite">
            <div className="empty-state">
              <p>Исправьте JSON слева, чтобы построить C4-диаграмму</p>
            </div>
          </div>
        )}
        <div className="c4-zoom-indicator">{Math.round(vt.scale * 100)}%</div>
      </main>

      {rightOpen ? (
      <aside className="c4-sidebar c4-sidebar-right" style={{ width: rightWidth }}>
        <div
          className="c4-resize-handle c4-resize-handle-right"
          onMouseDown={(event) => {
            event.preventDefault();
            setSidebarResize({ side: 'right', mx0: event.clientX, width0: rightWidth });
          }}
          title="Потяните, чтобы изменить ширину"
        />
        <div className="sidebar-header">
          <h1 className="app-title">Настройки</h1>
          <button type="button" className="sidebar-toggle-btn" onClick={() => setRightOpen(false)} title="Скрыть правую панель">×</button>
        </div>
        <div className="sidebar-body c4-editor-body">
          <div className="c4-panel">
            <div className="control-header"><span className="control-label">Типографика и сетка</span></div>
            {([
              ['nodeTitleSize', 'Заголовок узла', 12, 48],
              ['nodeMetaSize', 'Технология', 8, 28],
              ['nodeBodySize', 'Описание', 10, 32],
              ['relationSize', 'Подписи стрелок', 9, 32],
              ['nodeWidth', 'Мин. ширина', 160, 420],
              ['nodeHeight', 'Мин. высота', 90, 260],
              ['minGapX', 'Мин. зазор X', 32, 260],
              ['minGapY', 'Мин. зазор Y', 32, 260],
              ['gapX', 'Зазор сетки X', 40, 280],
              ['gapY', 'Зазор сетки Y', 40, 280],
              ['arrowStroke', 'Толщина стрелок', 1, 6],
            ] as const).map(([key, label, min, max]) => (
              <label key={key} className="c4-slider-row">
                <span>{label}</span>
                <input
                  type="range"
                  min={min}
                  max={max}
                  step={key === 'arrowStroke' ? 0.1 : 1}
                  value={settings[key]}
                  onChange={(event) => setSetting(key, Number(event.target.value))}
                  className="slider"
                />
                <b>{settings[key]}</b>
              </label>
            ))}
          </div>

          {selectedElement && (
            <div className="c4-panel">
              <div className="control-header"><span className="control-label">Выбранный элемент</span></div>
              <label className="mini-field">
                <span className="mini-label">Элемент</span>
                <select className="mini-select" value={selectedElement.id} onChange={(event) => setSelectedElementId(event.target.value)}>
                  {elements.map((element) => <option key={element.id} value={element.id}>{element.name}</option>)}
                </select>
              </label>
              <label className="mini-field">
                <span className="mini-label">Название</span>
                <input className="mini-input" value={selectedElement.name} onChange={(event) => updateElement(selectedElement.id, { name: event.target.value })} />
              </label>
              <label className="mini-field">
                <span className="mini-label">Технология</span>
                <input className="mini-input" value={selectedElement.technology ?? ''} onChange={(event) => updateElement(selectedElement.id, { technology: event.target.value })} />
              </label>
              <label className="mini-field">
                <span className="mini-label">Описание</span>
                <textarea className="mini-input c4-small-textarea" value={selectedElement.description ?? ''} onChange={(event) => updateElement(selectedElement.id, { description: event.target.value })} />
              </label>
              <div className="custom-grid-row">
                <label className="mini-field">
                  <span className="mini-label">Тип</span>
                  <select className="mini-select" value={selectedElement.shape} onChange={(event) => updateElement(selectedElement.id, { kind: event.target.value as C4Shape })}>
                    <option value="person">person</option>
                    <option value="container">container</option>
                    <option value="system">system</option>
                    <option value="database">database</option>
                  </select>
                </label>
                <label className="mini-field">
                  <span className="mini-label">Цвет</span>
                  <input className="mini-input" value={selectedElement.color ?? ''} onChange={(event) => updateElement(selectedElement.id, { color: event.target.value })} placeholder="#438fd1" />
                </label>
              </div>
              <p className="custom-grid-hint">Блоки адаптируются под текст и шрифты. Перетаскивание сохраняет ручную позицию до сброса «Автосетка».</p>
            </div>
          )}

          {parsed.doc && (
            <div className="c4-panel">
              <div className="control-header"><span className="control-label">Стрелки</span></div>
              <label className="mini-field">
                <span className="mini-label">Связь</span>
                <select className="mini-select" value={selectedRelationKey} onChange={(event) => setSelectedRelationKey(event.target.value)}>
                  <option value="">Выберите стрелку</option>
                  {parsed.doc.relationships.map((rel, index) => {
                    const key = relationKey(rel, index);
                    return <option key={key} value={key}>{rel.from} → {rel.to}</option>;
                  })}
                </select>
              </label>
              {selectedRelation && (
                <>
                  <label className="mini-field">
                    <span className="mini-label">Подпись</span>
                    <input className="mini-input" value={selectedRelation.label} onChange={(event) => updateRelation(selectedRelationIndex, { label: event.target.value })} />
                  </label>
                  <label className="mini-field">
                    <span className="mini-label">Технология</span>
                    <input className="mini-input" value={selectedRelation.technology ?? ''} onChange={(event) => updateRelation(selectedRelationIndex, { technology: event.target.value })} />
                  </label>
                  <label className="c4-slider-row">
                    <span>Смещение линии</span>
                    <input
                      type="range"
                      min={-220}
                      max={220}
                      value={relationOffsets[selectedRelationKey] ?? 0}
                      onChange={(event) => setRelationOffsets((prev) => ({ ...prev, [selectedRelationKey]: Number(event.target.value) }))}
                      className="slider"
                    />
                    <b>{relationOffsets[selectedRelationKey] ?? 0}</b>
                  </label>
                  <label className="c4-slider-row">
                    <span>Смещение подписи X</span>
                    <input
                      type="range"
                      min={-360}
                      max={360}
                      value={relationLabelOffsets[selectedRelationKey]?.dx ?? 0}
                      onChange={(event) =>
                        setRelationLabelOffsets((prev) => ({
                          ...prev,
                          [selectedRelationKey]: {
                            dx: Number(event.target.value),
                            dy: prev[selectedRelationKey]?.dy ?? 0,
                          },
                        }))
                      }
                      className="slider"
                    />
                    <b>{relationLabelOffsets[selectedRelationKey]?.dx ?? 0}</b>
                  </label>
                  <label className="c4-slider-row">
                    <span>Смещение подписи Y</span>
                    <input
                      type="range"
                      min={-360}
                      max={360}
                      value={relationLabelOffsets[selectedRelationKey]?.dy ?? 0}
                      onChange={(event) =>
                        setRelationLabelOffsets((prev) => ({
                          ...prev,
                          [selectedRelationKey]: {
                            dx: prev[selectedRelationKey]?.dx ?? 0,
                            dy: Number(event.target.value),
                          },
                        }))
                      }
                      className="slider"
                    />
                    <b>{relationLabelOffsets[selectedRelationKey]?.dy ?? 0}</b>
                  </label>
                  <button
                    type="button"
                    className="btn btn-secondary btn-full"
                    onClick={() =>
                      setRelationLabelOffsets((prev) => {
                        const next = { ...prev };
                        delete next[selectedRelationKey];
                        return next;
                      })
                    }
                  >
                    Сбросить позицию подписи
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </aside>
      ) : (
        <button type="button" className="c4-rail-toggle c4-rail-toggle-right" onClick={() => setRightOpen(true)}>Настройки</button>
      )}
    </div>
  );
}
