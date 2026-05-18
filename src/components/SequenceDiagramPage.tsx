import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent, RefObject } from 'react';

type ParticipantKind = 'actor' | 'object' | 'boundary' | 'control' | 'entity';
type MessageKind = 'sync' | 'async' | 'return' | 'create' | 'destroy';
type SequenceViewMode = 'full' | 'single' | 'refs';
type RefCollapseScope = 'custom' | 'sequences' | 'fragments' | 'both' | 'selectedSequence' | 'selectedFragment';
type SidebarResize = 'left' | 'right';
type ViewTransform = { x: number; y: number; scale: number };

interface SequenceParticipant {
  id: string;
  name: string;
  kind?: ParticipantKind;
}

interface SequenceMessage {
  from: string;
  to: string;
  label: string;
  type?: MessageKind;
  note?: string;
}

interface SequenceFragment {
  type: 'alt' | 'loop' | 'opt' | 'par' | 'ref';
  label: string;
  fromStep: number;
  toStep: number;
  lanes?: string[];
  collapsed?: boolean;
  refLabel?: string;
}

interface SequenceSlice {
  id: string;
  title: string;
  fromStep: number;
  toStep: number;
  lanes?: string[];
}

interface SequenceDocument {
  title: string;
  participants: SequenceParticipant[];
  messages: SequenceMessage[];
  fragments?: SequenceFragment[];
  sequences?: SequenceSlice[];
}

interface SequenceSettings {
  titleSize: number;
  participantSize: number;
  messageSize: number;
  noteSize: number;
  participantWidth: number;
  participantGap: number;
  stepGap: number;
  topGap: number;
  lifelineStroke: number;
}

interface SequenceLayoutParticipant extends SequenceParticipant {
  x: number;
  y: number;
  w: number;
  h: number;
}

type PositionOverrides = Record<string, { x: number; y: number }>;
type MessageOffsets = Record<string, number>;
type MessageLabelOffsets = Record<string, { x: number; y: number }>;
type DiagramSize = { w: number; h: number };
type SequenceActivation = { participantId: string; startY: number; endY: number; depth: number };
type SequenceRefBlock = {
  id: string;
  title: string;
  lanes?: string[];
  y: number;
  h: number;
  sourceIndex?: number;
  trigger?: SequenceMessage;
};
type SequenceOverviewLayout = { messageRows: number[]; refBlocks: SequenceRefBlock[] };

const MIN_CANVAS_W = 1900;
const MIN_CANVAS_H = 1080;

const SAMPLE_SEQUENCE: SequenceDocument = {
  title: 'UML диаграмма последовательности: просмотр видео',
  participants: [
    { id: 'user', name: 'Пользователь', kind: 'actor' },
    { id: 'browser', name: 'Браузер', kind: 'object' },
    { id: 'web', name: 'Веб-сервер', kind: 'boundary' },
    { id: 'auth', name: 'Сервер авторизации', kind: 'control' },
    { id: 'app', name: 'Сервер приложения', kind: 'entity' },
    { id: 'media', name: 'Медиа-сервер', kind: 'object' },
  ],
  messages: [
    { from: 'user', to: 'browser', label: 'логин', type: 'sync' },
    { from: 'browser', to: 'web', label: 'аутентифицировать', type: 'sync' },
    { from: 'web', to: 'auth', label: 'проверить пользователя', type: 'sync' },
    { from: 'auth', to: 'web', label: 'OK', type: 'return' },
    { from: 'web', to: 'app', label: 'получить каталог видео', type: 'sync' },
    { from: 'app', to: 'web', label: 'вернуть каталог видео', type: 'return' },
    { from: 'web', to: 'browser', label: 'показать каталог видео', type: 'return' },
    { from: 'user', to: 'browser', label: 'выбрать видео', type: 'sync' },
    { from: 'browser', to: 'web', label: 'получить страницу видео', type: 'sync' },
    { from: 'web', to: 'browser', label: 'показать страницу видео', type: 'return' },
    { from: 'user', to: 'browser', label: 'запустить видео', type: 'sync' },
    { from: 'browser', to: 'media', label: 'получить видеопоток', type: 'async' },
    { from: 'media', to: 'browser', label: 'поток видео', type: 'return' },
  ],
  fragments: [
    { type: 'alt', label: '[логин успешен] / [иначе]', fromStep: 1, toStep: 6, lanes: ['user', 'app'] },
    { type: 'ref', label: 'Получение видеопотока (рис. 2)', fromStep: 10, toStep: 12, lanes: ['user', 'media'] },
  ],
  sequences: [
    { id: 'auth', title: 'Авторизация и получение каталога', fromStep: 0, toStep: 6, lanes: ['user', 'app'] },
    { id: 'playback', title: 'Получение видеопотока', fromStep: 7, toStep: 12, lanes: ['user', 'media'] },
  ],
};

const DEFAULT_SETTINGS: SequenceSettings = {
  titleSize: 26,
  participantSize: 15,
  messageSize: 14,
  noteSize: 13,
  participantWidth: 150,
  participantGap: 145,
  stepGap: 78,
  topGap: 170,
  lifelineStroke: 1.6,
};

const SAMPLE_JSON = JSON.stringify(SAMPLE_SEQUENCE, null, 2);

function isSequenceDocument(value: unknown): value is SequenceDocument {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<SequenceDocument>;
  return Array.isArray(v.participants) && Array.isArray(v.messages);
}

function messageKey(message: SequenceMessage, index: number) {
  return `${index}:${message.from}->${message.to}`;
}

function sequenceKey(sequence: SequenceSlice, index: number) {
  return sequence.id || `sequence-${index + 1}`;
}

function fragmentKey(fragment: SequenceFragment, index: number) {
  return `${index}:${fragment.type}:${fragment.fromStep}-${fragment.toStep}`;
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

function sequenceParticipantWidth(doc: SequenceDocument, settings: SequenceSettings) {
  const longestName = Math.max(0, ...doc.participants.map((participant) => participant.name.length));
  return Math.max(settings.participantWidth, Math.min(260, longestName * settings.participantSize * 0.42 + 72));
}

function sequenceParticipantGap(settings: SequenceSettings) {
  return Math.max(settings.participantGap, settings.messageSize * 12 + 24, 178);
}

function sequenceStepGap(settings: SequenceSettings) {
  return Math.max(settings.stepGap, settings.messageSize * 4.2 + 50);
}

function sequenceBaseWidth(doc: SequenceDocument, settings: SequenceSettings) {
  const participantWidth = sequenceParticipantWidth(doc, settings);
  const participantGap = sequenceParticipantGap(settings);
  const totalWidth =
    doc.participants.length * participantWidth +
    Math.max(0, doc.participants.length - 1) * participantGap;
  return Math.max(MIN_CANVAS_W, totalWidth + 280);
}

function sequenceMessageRows(
  doc: SequenceDocument,
  settings: SequenceSettings,
  participants: SequenceLayoutParticipant[],
  messageOffsets: MessageOffsets
) {
  const byId = new Map(participants.map((participant) => [participant.id, participant]));
  const lifelineTop = settings.topGap + 62;
  const starts = new Map<number, number>();
  const ends = new Map<number, number>();
  (doc.fragments ?? []).forEach((fragment) => {
    starts.set(fragment.fromStep, (starts.get(fragment.fromStep) ?? 0) + 1);
    ends.set(fragment.toStep, (ends.get(fragment.toStep) ?? 0) + 1);
  });

  let cursor = Math.max(72, settings.messageSize * 3.2);
  return doc.messages.map((message, index) => {
    cursor += (starts.get(index) ?? 0) * Math.max(86, settings.noteSize * 5.2);
    const from = byId.get(message.from);
    const to = byId.get(message.to);
    const span = from && to ? Math.abs((to.x + to.w / 2) - (from.x + from.w / 2)) : settings.participantWidth;
    const maxChars = Math.max(12, Math.floor(span / (settings.messageSize * 0.5)));
    const lines = splitText(message.label, maxChars, 4);
    const labelHeight = lines.length * (settings.messageSize + 4) + 54;
    const selfExtra = message.from === message.to ? Math.max(86, lines.length * (settings.messageSize + 4) + 48) : 0;
    const y = lifelineTop + cursor + (messageOffsets[messageKey(message, index)] ?? 0);
    cursor += Math.max(sequenceStepGap(settings), labelHeight + selfExtra);
    cursor += (ends.get(index) ?? 0) * Math.max(54, settings.noteSize * 3.6);
    return y;
  });
}

function stepsOverlap(aFrom: number, aTo: number, bFrom: number, bTo: number) {
  return Math.max(aFrom, bFrom) <= Math.min(aTo, bTo);
}

function fragmentLayoutLevels(fragments: SequenceFragment[] = []) {
  const placed: Array<{ from: number; to: number; level: number }> = [];
  return fragments.map((fragment) => {
    const from = Math.min(fragment.fromStep, fragment.toStep);
    const to = Math.max(fragment.fromStep, fragment.toStep);
    let level = 0;
    while (placed.some((item) => item.level === level && stepsOverlap(from, to, item.from, item.to))) {
      level += 1;
    }
    placed.push({ from, to, level });
    return level;
  });
}

function collapseScopeLabel(scope: RefCollapseScope) {
  switch (scope) {
    case 'sequences':
      return 'Все sequence';
    case 'fragments':
      return 'Все fragments';
    case 'both':
      return 'Sequence + fragments';
    case 'selectedSequence':
      return 'Только выбранный sequence';
    case 'selectedFragment':
      return 'Только выбранный fragment';
    default:
      return 'Только вручную схлопнутые';
  }
}

function sequenceCanvasSize(
  doc: SequenceDocument,
  settings: SequenceSettings,
  participants: SequenceLayoutParticipant[],
  rows: number[],
  refBlocks: SequenceRefBlock[] = []
): DiagramSize {
  const step = sequenceStepGap(settings);
  const maxParticipantRight = participants.length ? Math.max(...participants.map((participant) => participant.x + participant.w)) : 0;
  const width = Math.max(sequenceBaseWidth(doc, settings), maxParticipantRight + 160);
  const lastMessageY = rows.length ? Math.max(...rows) : settings.topGap + 62 + step;
  const lastRefY = refBlocks.length ? Math.max(...refBlocks.map((block) => block.y + block.h)) : 0;
  const maxFragmentBottom = Math.max(
    0,
    ...(doc.fragments ?? []).map((fragment) => {
      const endRow = rows[Math.min(fragment.toStep, rows.length - 1)] ?? lastMessageY;
      return endRow + Math.max(90, step * 0.8);
    })
  );
  const minHeight = refBlocks.length && rows.length === 0 ? 680 : MIN_CANVAS_H;
  const height = Math.max(minHeight, lastMessageY + 220, lastRefY + 160, maxFragmentBottom + 180);
  return { w: Math.ceil(width), h: Math.ceil(height) };
}

function collapsedRanges(doc: SequenceDocument, scope: RefCollapseScope, selectedSequenceId = '', selectedFragmentKey = '') {
  const ranges: Array<{ id: string; title: string; lanes?: string[]; from: number; to: number; trigger?: SequenceMessage; sourceIndex: number; kind: 'sequence' | 'fragment' }> = [];
  const includeSequences = ['sequences', 'both', 'selectedSequence'].includes(scope);
  const includeFragments = ['fragments', 'both', 'selectedFragment'].includes(scope);
  if (includeSequences) {
    (doc.sequences ?? []).forEach((sequence, index) => {
      if (scope === 'selectedSequence' && sequenceKey(sequence, index) !== selectedSequenceId) return;
      const from = clampSequenceStep(sequence.fromStep, doc);
      const to = clampSequenceStep(sequence.toStep, doc);
      ranges.push({
        id: sequenceKey(sequence, index),
        title: sequence.title,
        lanes: sequence.lanes,
        from: Math.min(from, to),
        to: Math.max(from, to),
        trigger: doc.messages[Math.min(from, to)],
        sourceIndex: index,
        kind: 'sequence',
      });
    });
  }
  (doc.fragments ?? []).forEach((fragment, index) => {
    const isSelected = fragmentKey(fragment, index) === selectedFragmentKey;
    const shouldCollapse =
      (scope === 'custom' && (fragment.collapsed || fragment.type === 'ref')) ||
      (includeFragments && (scope !== 'selectedFragment' || isSelected));
    if (!shouldCollapse) return;
    const from = clampSequenceStep(fragment.fromStep, doc);
    const to = clampSequenceStep(fragment.toStep, doc);
    ranges.push({
      id: `fragment-${fragmentKey(fragment, index)}`,
      title: fragment.refLabel || fragment.label || `Fragment ${index + 1}`,
      lanes: fragment.lanes,
      from: Math.min(from, to),
      to: Math.max(from, to),
      trigger: doc.messages[Math.min(from, to)],
      sourceIndex: index,
      kind: 'fragment',
    });
  });

  return ranges.sort((a, b) => a.from - b.from || (b.to - b.from) - (a.to - a.from));
}

function sequenceOverviewLayout(
  sourceDoc: SequenceDocument,
  renderDoc: SequenceDocument,
  settings: SequenceSettings,
  participants: SequenceLayoutParticipant[],
  sourceIndexes: number[],
  messageOffsets: MessageOffsets,
  collapseScope: RefCollapseScope,
  selectedSequenceId: string,
  selectedFragmentKey: string
): SequenceOverviewLayout {
  const byId = new Map(participants.map((participant) => [participant.id, participant]));
  const ranges = collapsedRanges(sourceDoc, collapseScope, selectedSequenceId, selectedFragmentKey);
  const messageRows: number[] = [];
  const refBlocks: SequenceRefBlock[] = [];
  const lifelineTop = settings.topGap + 62;
  const blockH = Math.max(86, settings.noteSize * 5.2 + 34);
  const blockGap = Math.max(58, settings.stepGap * 0.72);
  const triggerReserve = Math.max(44, settings.messageSize * 3.4);
  let cursor = Math.max(72, settings.messageSize * 3.2);
  let sourceIndex = 0;
  let visibleMessageIndex = 0;
  let rangeIndex = 0;

  while (sourceIndex < sourceDoc.messages.length || rangeIndex < ranges.length) {
    const nextRange = ranges[rangeIndex];
    if (nextRange && nextRange.from <= sourceIndex) {
      const y = lifelineTop + cursor + triggerReserve;
      refBlocks.push({
        id: nextRange.id,
        title: nextRange.title,
        lanes: nextRange.lanes,
        y,
        h: blockH,
        sourceIndex: nextRange.sourceIndex,
        trigger: nextRange.trigger,
      });
      cursor += triggerReserve + blockH + blockGap;
      sourceIndex = Math.max(sourceIndex, nextRange.to + 1);
      rangeIndex += 1;
      continue;
    }

    const visibleSourceIndex = sourceIndexes[visibleMessageIndex];
    if (visibleSourceIndex === sourceIndex) {
      const message = renderDoc.messages[visibleMessageIndex];
      const from = byId.get(message.from);
      const to = byId.get(message.to);
      const span = from && to ? Math.abs((to.x + to.w / 2) - (from.x + from.w / 2)) : settings.participantWidth;
      const maxChars = Math.max(12, Math.floor(span / (settings.messageSize * 0.5)));
      const lines = splitText(message.label, maxChars, 4);
      const labelHeight = lines.length * (settings.messageSize + 4) + 54;
      const selfExtra = message.from === message.to ? Math.max(86, lines.length * (settings.messageSize + 4) + 48) : 0;
      const key = messageKey(message, visibleMessageIndex);
      messageRows[visibleMessageIndex] = lifelineTop + cursor + (messageOffsets[key] ?? 0);
      cursor += Math.max(sequenceStepGap(settings), labelHeight + selfExtra);
      visibleMessageIndex += 1;
    }
    sourceIndex += 1;
  }

  return { messageRows, refBlocks };
}

function sequenceOverviewDoc(doc: SequenceDocument, collapseScope: RefCollapseScope, selectedSequenceId = '', selectedFragmentKey = ''): { doc: SequenceDocument; sourceIndexes: number[] } {
  const ranges = collapsedRanges(doc, collapseScope, selectedSequenceId, selectedFragmentKey);
  const covered = new Set<number>();
  const collapsedFragmentKeys = new Set(
    ranges
      .filter((range) => range.kind === 'fragment')
      .map((range) => String(range.id).replace(/^fragment-/, ''))
  );
  ranges.forEach((range) => {
    for (let step = range.from; step <= range.to; step += 1) covered.add(step);
  });
  const sourceIndexes: number[] = [];
  const messages = doc.messages.filter((_, index) => {
    const visible = !covered.has(index);
    if (visible) sourceIndexes.push(index);
    return visible;
  });
  return {
    doc: {
      ...doc,
      messages,
      fragments: (doc.fragments ?? []).filter((fragment) => {
        const key = fragmentKey(fragment, doc.fragments?.indexOf(fragment) ?? -1);
        if (collapsedFragmentKeys.has(key)) return false;
        if (collapseScope === 'sequences' || collapseScope === 'selectedSequence') return false;
        if (fragment.type === 'ref' || fragment.collapsed) return false;
        const from = Math.min(fragment.fromStep, fragment.toStep);
        const to = Math.max(fragment.fromStep, fragment.toStep);
        for (let step = from; step <= to; step += 1) {
          if (covered.has(step)) return false;
        }
        return true;
      }),
    },
    sourceIndexes,
  };
}

function sequenceVisibleDoc(doc: SequenceDocument, mode: SequenceViewMode, selectedSequenceId: string): SequenceDocument {
  if (mode !== 'single') return doc;
  const selectedIndex = (doc.sequences ?? []).findIndex((sequence, index) => sequenceKey(sequence, index) === selectedSequenceId);
  const selected = selectedIndex >= 0 ? doc.sequences?.[selectedIndex] : doc.sequences?.[0];
  if (!selected) return doc;
  const fromStep = Math.max(0, selected.fromStep);
  const toStep = Math.min(doc.messages.length - 1, selected.toStep);
  const messages = doc.messages.slice(fromStep, toStep + 1);
  const usedParticipantIds = new Set<string>(selected.lanes ?? []);
  messages.forEach((message) => {
    usedParticipantIds.add(message.from);
    usedParticipantIds.add(message.to);
  });
  const participants = doc.participants.filter((participant) => usedParticipantIds.has(participant.id));
  const fragments = (doc.fragments ?? [])
    .filter((fragment) => fragment.fromStep >= fromStep && fragment.toStep <= toStep)
    .map((fragment) => ({
      ...fragment,
      fromStep: fragment.fromStep - fromStep,
      toStep: fragment.toStep - fromStep,
    }));
  return {
    title: selected.title,
    participants: participants.length ? participants : doc.participants,
    messages,
    fragments,
  };
}

function clampSequenceStep(value: number, doc: SequenceDocument) {
  return Math.max(0, Math.min(Math.max(0, doc.messages.length - 1), value));
}

function sequenceActivationRects(
  doc: SequenceDocument,
  rows: number[],
  participants: SequenceLayoutParticipant[],
  settings: SequenceSettings
): SequenceActivation[] {
  const participantIds = new Set(participants.map((participant) => participant.id));
  const open: Array<{ caller: string; callee: string; startY: number; depth: number }> = [];
  const activeDepths = new Map<string, number>();
  const activations: SequenceActivation[] = [];

  doc.messages.forEach((message, index) => {
    const y = rows[index] ?? settings.topGap + 62 + index * sequenceStepGap(settings);
    if (!participantIds.has(message.from) || !participantIds.has(message.to)) return;

    if (message.type === 'return') {
      const callIndex = [...open].reverse().findIndex((call) => call.caller === message.to && call.callee === message.from);
      if (callIndex >= 0) {
        const actualIndex = open.length - 1 - callIndex;
        const [call] = open.splice(actualIndex, 1);
        const count = activeDepths.get(call.callee) ?? 1;
        activeDepths.set(call.callee, Math.max(0, count - 1));
        activations.push({
          participantId: call.callee,
          startY: call.startY,
          endY: Math.max(y, call.startY + settings.messageSize * 2.6),
          depth: call.depth,
        });
      }
      return;
    }

    if (message.type === 'async' || message.type === 'destroy') return;
    const depth = activeDepths.get(message.to) ?? 0;
    activeDepths.set(message.to, depth + 1);
    open.push({ caller: message.from, callee: message.to, startY: y, depth });
  });

  const fallbackEnd = rows.length ? Math.max(...rows) + Math.max(48, settings.stepGap * 0.42) : settings.topGap + 180;
  open.forEach((call) => {
    activations.push({
      participantId: call.callee,
      startY: call.startY,
      endY: Math.max(fallbackEnd, call.startY + settings.messageSize * 2.6),
      depth: call.depth,
    });
  });
  return activations;
}

function normalizeParticipants(doc: SequenceDocument, settings: SequenceSettings, overrides: PositionOverrides, canvasWidth: number) {
  const participantWidth = sequenceParticipantWidth(doc, settings);
  const participantGap = sequenceParticipantGap(settings);
  const totalWidth =
    doc.participants.length * participantWidth +
    Math.max(0, doc.participants.length - 1) * participantGap;
  const startX = Math.max(90, (canvasWidth - totalWidth) / 2);
  return doc.participants.map((participant, index): SequenceLayoutParticipant => {
    const base = {
      ...participant,
      kind: participant.kind ?? 'object',
      x: startX + index * (participantWidth + participantGap),
      y: settings.topGap,
      w: participantWidth,
      h: Math.max(62, settings.participantSize * 3.4),
    };
    return overrides[participant.id] ? { ...base, ...overrides[participant.id] } : base;
  });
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
  const width = Number(svg.dataset.exportWidth ?? MIN_CANVAS_W);
  const height = Number(svg.dataset.exportHeight ?? MIN_CANVAS_H);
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
  downloadBlob(new Blob([source], { type: 'image/svg+xml;charset=utf-8' }), 'uml-sequence.svg');
}

function exportPng(svg: SVGSVGElement): void {
  const source = new XMLSerializer().serializeToString(buildExportSvg(svg));
  const url = URL.createObjectURL(new Blob([source], { type: 'image/svg+xml;charset=utf-8' }));
  const width = Number(svg.dataset.exportWidth ?? MIN_CANVAS_W);
  const height = Number(svg.dataset.exportHeight ?? MIN_CANVAS_H);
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
      if (blob) downloadBlob(blob, 'uml-sequence.png');
      URL.revokeObjectURL(url);
    }, 'image/png');
  };
  img.src = url;
}

function ParticipantHead({ participant }: { participant: SequenceLayoutParticipant }) {
  const cx = participant.x + participant.w / 2;
  const y = participant.y;
  if (participant.kind === 'actor') {
    return (
      <g>
        <circle cx={cx} cy={y - 56} r="12" fill="#fff" stroke="#111" strokeWidth="2" />
        <path d={`M ${cx} ${y - 44} L ${cx} ${y - 17} M ${cx - 25} ${y - 34} L ${cx + 25} ${y - 34} M ${cx} ${y - 17} L ${cx - 24} ${y + 13} M ${cx} ${y - 17} L ${cx + 24} ${y + 13}`} fill="none" stroke="#111" strokeWidth="2" strokeLinecap="round" />
      </g>
    );
  }
  if (participant.kind === 'boundary' || participant.kind === 'entity' || participant.kind === 'control') {
    const iconY = y - 38;
    return (
      <g fill="#fff" stroke="#111" strokeWidth="1.5">
        <circle cx={cx} cy={iconY} r="28" />
        {participant.kind === 'boundary' && <path d={`M ${cx - 48} ${iconY - 28} L ${cx - 48} ${iconY + 28}`} />}
        {participant.kind === 'entity' && <path d={`M ${cx - 28} ${iconY + 30} L ${cx + 28} ${iconY + 30}`} />}
        {participant.kind === 'control' && <path d={`M ${cx + 8} ${iconY - 23} L ${cx + 34} ${iconY - 36} M ${cx + 8} ${iconY - 23} L ${cx + 28} ${iconY - 12}`} />}
      </g>
    );
  }
  return null;
}

function SequenceDiagram({
  doc,
  participants,
  settings,
  messageOffsets,
  messageLabelOffsets,
  messageRows,
  refBlocks,
  canvasSize,
  selectedParticipantId,
  selectedMessageKey,
  svgRef,
  viewTransform,
  onSelectParticipant,
  onSelectMessage,
  onSetMessageOffset,
  onSetMessageLabelOffset,
  onMoveParticipant,
  onBeginPan,
}: {
  doc: SequenceDocument;
  participants: SequenceLayoutParticipant[];
  settings: SequenceSettings;
  messageOffsets: MessageOffsets;
  messageLabelOffsets: MessageLabelOffsets;
  messageRows: number[];
  refBlocks: SequenceRefBlock[];
  canvasSize: DiagramSize;
  selectedParticipantId: string;
  selectedMessageKey: string;
  svgRef: RefObject<SVGSVGElement | null>;
  viewTransform: ViewTransform;
  onSelectParticipant(id: string): void;
  onSelectMessage(key: string): void;
  onSetMessageOffset(key: string, offset: number): void;
  onSetMessageLabelOffset(key: string, offset: { x: number; y: number }): void;
  onMoveParticipant(id: string, x: number, y: number): void;
  onBeginPan(event: ReactMouseEvent<SVGSVGElement>): void;
}) {
  const byId = useMemo(() => new Map(participants.map((participant) => [participant.id, participant])), [participants]);
  const dragRef = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const messageDragRef = useRef<{ key: string; baseY: number } | null>(null);
  const labelDragRef = useRef<{ key: string; dx: number; dy: number } | null>(null);
  const lifelineTop = settings.topGap + 62;
  const stepGap = sequenceStepGap(settings);
  const lifelineStart = Math.min(lifelineTop, ...participants.map((participant) => participant.y + participant.h));
  const lifelineBottom = canvasSize.h - 130;
  const activations = useMemo(
    () => sequenceActivationRects(doc, messageRows, participants, settings),
    [doc, messageRows, participants, settings]
  );
  const fragmentLevels = useMemo(() => fragmentLayoutLevels(doc.fragments), [doc.fragments]);

  const handlePointerMove = (event: PointerEvent<SVGSVGElement>) => {
    if (labelDragRef.current && svgRef.current) {
      const point = getSvgPoint(svgRef.current, event.clientX, event.clientY);
      const diagramPoint = {
        x: (point.x - viewTransform.x) / viewTransform.scale,
        y: (point.y - viewTransform.y) / viewTransform.scale,
      };
      onSetMessageLabelOffset(labelDragRef.current.key, {
        x: Math.round(diagramPoint.x - labelDragRef.current.dx),
        y: Math.round(diagramPoint.y - labelDragRef.current.dy),
      });
      return;
    }
    if (messageDragRef.current && svgRef.current) {
      const point = getSvgPoint(svgRef.current, event.clientX, event.clientY);
      const diagramPoint = {
        x: (point.x - viewTransform.x) / viewTransform.scale,
        y: (point.y - viewTransform.y) / viewTransform.scale,
      };
      onSetMessageOffset(messageDragRef.current.key, Math.round(diagramPoint.y - messageDragRef.current.baseY));
      return;
    }
    if (!dragRef.current || !svgRef.current) return;
    const point = getSvgPoint(svgRef.current, event.clientX, event.clientY);
    const diagramPoint = {
      x: (point.x - viewTransform.x) / viewTransform.scale,
      y: (point.y - viewTransform.y) / viewTransform.scale,
    };
    onMoveParticipant(dragRef.current.id, diagramPoint.x - dragRef.current.dx, diagramPoint.y - dragRef.current.dy);
  };

  const handlePointerUp = (event: PointerEvent<SVGSVGElement>) => {
    dragRef.current = null;
    messageDragRef.current = null;
    labelDragRef.current = null;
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
        <marker id="seq-sync-arrow" markerWidth="12" markerHeight="10" refX="10" refY="5" orient="auto" markerUnits="strokeWidth">
          <path d="M 0 0 L 11 5 L 0 10 z" fill="#111" />
        </marker>
        <marker id="seq-async-arrow" markerWidth="12" markerHeight="10" refX="10" refY="5" orient="auto" markerUnits="strokeWidth">
          <path d="M 0 0 L 11 5 L 0 10" fill="none" stroke="#111" strokeWidth="1.4" />
        </marker>
        <pattern id="seq-grid" width="24" height="24" patternUnits="userSpaceOnUse">
          <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#d8e4f0" strokeWidth="0.5" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="#eef2f7" />
      <rect width="100%" height="100%" fill="url(#seq-grid)" />
      <g className="notation-diagram-content" transform={`translate(${viewTransform.x},${viewTransform.y}) scale(${viewTransform.scale})`} fontFamily="Inter, Arial, sans-serif">
        <rect x="38" y="38" width={canvasSize.w - 76} height={canvasSize.h - 76} fill="#fff" stroke="#111" strokeWidth="1.5" />
        <text x="70" y="86" fontSize={settings.titleSize} fontWeight="900" fill="#111">{doc.title}</text>

        {participants.map((participant) => {
          const cx = participant.x + participant.w / 2;
          return (
            <path
              key={`${participant.id}-lifeline`}
              d={`M ${cx} ${lifelineStart} V ${lifelineBottom}`}
              stroke="#777"
              strokeWidth={settings.lifelineStroke}
              strokeDasharray="10 9"
              pointerEvents="none"
            />
          );
        })}

        {activations.map((activation, index) => {
          const participant = byId.get(activation.participantId);
          if (!participant) return null;
          const cx = participant.x + participant.w / 2 + activation.depth * 9;
          return (
            <rect
              key={`${activation.participantId}-${activation.startY}-${index}`}
              x={cx - 7}
              y={activation.startY}
              width="14"
              height={Math.max(28, activation.endY - activation.startY)}
              fill="#fff"
              stroke="#777"
              strokeWidth="1"
              pointerEvents="none"
            />
          );
        })}

        {doc.fragments?.map((fragment, index) => {
          const fragmentParticipants = (fragment.lanes ?? [])
            .map((lane) => byId.get(lane))
            .filter((participant): participant is SequenceLayoutParticipant => Boolean(participant));
          const scoped = fragmentParticipants.length ? fragmentParticipants : participants;
          if (scoped.length === 0) return null;
          const fragmentLevel = fragmentLevels[index] ?? 0;
          const nestedInset = fragmentLevel * Math.max(28, settings.noteSize * 2.15);
          const minX = Math.min(...scoped.map((participant) => participant.x));
          const maxX = Math.max(...scoped.map((participant) => participant.x + participant.w));
          const x = Math.max(52, minX - 86 + nestedInset);
          const w = Math.max(220, maxX - minX + 172 - nestedInset * 2);
          const labelLines = splitText(fragment.label, Math.max(18, Math.floor((w - 32) / (settings.noteSize * 0.48))), 3);
          const headerH = Math.max(44, labelLines.length * (settings.noteSize + 4) + 30);
          const startRow = messageRows[Math.max(0, Math.min(fragment.fromStep, messageRows.length - 1))] ?? lifelineTop + stepGap;
          const endRow = messageRows[Math.max(0, Math.min(fragment.toStep, messageRows.length - 1))] ?? startRow + stepGap;
          const nestedY = fragmentLevel * Math.max(58, headerH + settings.noteSize + 10);
          const y = Math.max(lifelineTop + 18, startRow - headerH - 34 + nestedY);
          const h = Math.max(headerH + 118, endRow - y + Math.max(92, stepGap * 0.86) + fragmentLevel * 10);
          if (fragment.type === 'ref') {
            return (
              <g key={`${fragment.type}-${index}`}>
                <rect x={x} y={y} width={w} height={h} fill="#fff" stroke="#111" strokeWidth="1.4" />
                <path d={`M ${x} ${y} H ${x + 74} L ${x + 56} ${y + 28} H ${x} Z`} fill="#fff" stroke="#111" strokeWidth="1.4" />
                <text x={x + 13} y={y + 20} fontSize={settings.noteSize} fontWeight="900">ref</text>
                {labelLines.map((line, lineIndex) => (
                  <text
                    key={`${fragment.type}-${index}-${line}`}
                    x={x + w / 2}
                    y={y + h / 2 - ((labelLines.length - 1) * (settings.noteSize + 5)) / 2 + lineIndex * (settings.noteSize + 5)}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fontSize={settings.noteSize + 2}
                    fill="#111"
                  >
                    {line}
                  </text>
                ))}
              </g>
            );
          }
          return (
            <g key={`${fragment.type}-${index}`}>
              <rect x={x} y={y} width={w} height={h} fill="none" stroke="#111" strokeWidth="1.2" />
              <path d={`M ${x} ${y} H ${x + 72} L ${x + 56} ${y + 28} H ${x} Z`} fill="#fff" stroke="#111" strokeWidth="1.2" />
              <text x={x + 12} y={y + 20} fontSize={settings.noteSize} fontWeight="800">{fragment.type}</text>
              {labelLines.map((line, lineIndex) => (
                <text key={`${fragment.type}-${index}-${line}`} x={x + 12} y={y + 46 + lineIndex * (settings.noteSize + 4)} fontSize={settings.noteSize}>{line}</text>
              ))}
              {fragment.label.includes('/') && (
                <path d={`M ${x} ${y + headerH + (h - headerH) / 2} H ${x + w}`} stroke="#111" strokeDasharray="10 10" />
              )}
            </g>
          );
        })}

        {participants.map((participant) => {
          const cx = participant.x + participant.w / 2;
          return (
            <g
              key={participant.id}
              className="c4-node"
              onPointerDown={(event) => {
                if (!svgRef.current) return;
                event.preventDefault();
                event.stopPropagation();
                const point = getSvgPoint(svgRef.current, event.clientX, event.clientY);
                const diagramPoint = {
                  x: (point.x - viewTransform.x) / viewTransform.scale,
                  y: (point.y - viewTransform.y) / viewTransform.scale,
                };
                dragRef.current = { id: participant.id, dx: diagramPoint.x - participant.x, dy: diagramPoint.y - participant.y };
                onSelectParticipant(participant.id);
                event.currentTarget.ownerSVGElement?.setPointerCapture(event.pointerId);
              }}
            >
              <ParticipantHead participant={participant} />
              <rect
                x={participant.x}
                y={participant.y}
                width={participant.w}
                height={participant.h}
                fill="#fff"
                stroke={selectedParticipantId === participant.id ? '#f4a62a' : '#777'}
                strokeWidth={selectedParticipantId === participant.id ? 3 : 1.6}
              />
              {splitText(participant.name, Math.max(10, Math.floor(participant.w / (settings.participantSize * 0.55))), 2).map((line, lineIndex, lines) => (
                <text key={line} x={cx} y={participant.y + participant.h / 2 - ((lines.length - 1) * (settings.participantSize + 4)) / 2 + lineIndex * (settings.participantSize + 4)} textAnchor="middle" dominantBaseline="middle" fontSize={settings.participantSize} fontWeight="700">{line}</text>
              ))}
            </g>
          );
        })}

        {refBlocks.map((block) => {
          const blockParticipants = (block.lanes ?? [])
            .map((lane) => byId.get(lane))
            .filter((participant): participant is SequenceLayoutParticipant => Boolean(participant));
          const scoped = blockParticipants.length ? blockParticipants : participants;
          if (scoped.length === 0) return null;
          const minX = Math.min(...scoped.map((participant) => participant.x));
          const maxX = Math.max(...scoped.map((participant) => participant.x + participant.w));
          const x = Math.max(52, minX - 34);
          const w = maxX - minX + 68;
          const labelLines = splitText(block.title, Math.max(16, Math.floor((w - 120) / (settings.noteSize * 0.48))), 2);
          const triggerFrom = block.trigger ? byId.get(block.trigger.from) : null;
          const triggerTo = block.trigger ? byId.get(block.trigger.to) : null;
          const triggerY = block.y - Math.max(26, settings.messageSize * 2.1);
          const triggerDir = triggerFrom && triggerTo && triggerTo.x >= triggerFrom.x ? 1 : -1;
          const triggerLines = block.trigger
            ? splitText(block.trigger.label || block.title, Math.max(14, Math.floor(Math.abs(((triggerTo?.x ?? 0) + (triggerTo?.w ?? 0) / 2) - ((triggerFrom?.x ?? 0) + (triggerFrom?.w ?? 0) / 2)) / (settings.messageSize * 0.52))), 2)
            : [];
          return (
            <g key={block.id}>
              {triggerFrom && triggerTo && triggerFrom.id !== triggerTo.id && (
                <g>
                  <path
                    d={`M ${triggerFrom.x + triggerFrom.w / 2 + triggerDir * 8} ${triggerY} H ${triggerTo.x + triggerTo.w / 2 - triggerDir * 10}`}
                    fill="none"
                    stroke="#111"
                    strokeWidth="1.7"
                    markerEnd="url(#seq-sync-arrow)"
                  />
                  {triggerLines.map((line, lineIndex) => (
                    <text
                      key={`${block.id}-trigger-${line}`}
                      x={(triggerFrom.x + triggerFrom.w / 2 + triggerTo.x + triggerTo.w / 2) / 2}
                      y={triggerY - 12 - (triggerLines.length - 1 - lineIndex) * (settings.messageSize + 4)}
                      textAnchor="middle"
                      fontSize={settings.messageSize}
                      fill="#111"
                    >
                      {line}
                    </text>
                  ))}
                </g>
              )}
              <rect x={x} y={block.y} width={w} height={block.h} fill="#fff" stroke="#111" strokeWidth="1.4" />
              <path d={`M ${x} ${block.y} H ${x + 74} L ${x + 56} ${block.y + 28} H ${x} Z`} fill="#fff" stroke="#111" strokeWidth="1.4" />
              <text x={x + 13} y={block.y + 20} fontSize={settings.noteSize} fontWeight="900">ref</text>
              {labelLines.map((line, lineIndex) => (
                <text
                  key={`${block.id}-${line}`}
                  x={x + w / 2}
                  y={block.y + block.h / 2 - ((labelLines.length - 1) * (settings.noteSize + 5)) / 2 + lineIndex * (settings.noteSize + 5)}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fontSize={settings.noteSize + 2}
                  fill="#111"
                >
                  {line}
                </text>
              ))}
            </g>
          );
        })}

        {doc.messages.map((message, index) => {
          const from = byId.get(message.from);
          const to = byId.get(message.to);
          if (!from || !to) return null;
          const key = messageKey(message, index);
          const y = messageRows[index] ?? lifelineTop + (index + 0.65) * stepGap + (messageOffsets[key] ?? 0);
          const x1 = from.x + from.w / 2;
          const x2 = to.x + to.w / 2;
          const dir = x2 >= x1 ? 1 : -1;
          const marker = message.type === 'async' || message.type === 'return' ? 'url(#seq-async-arrow)' : 'url(#seq-sync-arrow)';
          const dash = message.type === 'return' ? '10 8' : undefined;
          const lines = splitText(message.label, Math.max(14, Math.floor(Math.abs(x2 - x1) / (settings.messageSize * 0.48))), 4);
          const selfLoopW = Math.max(92, settings.participantWidth * 0.74);
          const selfLoopH = Math.max(50, lines.length * (settings.messageSize + 4) + 32);
          const selfDir = x1 + selfLoopW + 40 < canvasSize.w - 70 ? 1 : -1;
          const selfOuterX = x1 + selfDir * selfLoopW;
          const autoLabelX = message.from === message.to ? x1 + selfDir * selfLoopW * 0.58 : (x1 + x2) / 2;
          const autoLabelY = message.from === message.to ? y - 22 : y - 14;
          const labelOffset = messageLabelOffsets[key] ?? { x: 0, y: 0 };
          const labelX = autoLabelX + labelOffset.x;
          const labelY = autoLabelY + labelOffset.y;
          return (
            <g key={key} className="c4-relation" onClick={() => onSelectMessage(key)}>
              {message.from === message.to ? (
                <path d={`M ${x1 + selfDir * 8} ${y} H ${selfOuterX} V ${y + selfLoopH} H ${x1 + selfDir * 12}`} fill="none" stroke={selectedMessageKey === key ? '#f4a62a' : '#111'} strokeWidth="1.7" markerEnd={marker} strokeDasharray={dash} />
              ) : (
                <path d={`M ${x1 + dir * 8} ${y} H ${x2 - dir * 10}`} fill="none" stroke={selectedMessageKey === key ? '#f4a62a' : '#111'} strokeWidth="1.7" markerEnd={marker} strokeDasharray={dash} />
              )}
              <g
                className="c4-relation"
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
                  labelDragRef.current = { key, dx: diagramPoint.x - labelOffset.x, dy: diagramPoint.y - labelOffset.y };
                  onSelectMessage(key);
                  event.currentTarget.ownerSVGElement?.setPointerCapture(event.pointerId);
                }}
              >
                {lines.map((line, lineIndex) => (
                  <text key={line} x={labelX} y={labelY - (lines.length - 1 - lineIndex) * (settings.messageSize + 4)} textAnchor="middle" fontSize={settings.messageSize} fill="#111">{line}</text>
                ))}
              </g>
              {selectedMessageKey === key && (
                <circle
                  cx={(x1 + x2) / 2}
                  cy={y}
                  r="7"
                  fill="#fff"
                  stroke="#f4a62a"
                  strokeWidth="2.5"
                  onPointerDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    messageDragRef.current = { key, baseY: (messageRows[index] ?? y) - (messageOffsets[key] ?? 0) };
                    event.currentTarget.ownerSVGElement?.setPointerCapture(event.pointerId);
                  }}
                />
              )}
              {message.note && <text x={Math.max(x1, x2) + 18} y={y + 5} fontSize={settings.noteSize} fill="#555">{message.note}</text>}
            </g>
          );
        })}
      </g>
    </svg>
  );
}

const SEQUENCE_AI_PROMPT = `Ты эксперт по UML. Сгенерируй JSON для UML Sequence Diagram.

Верни строго валидный JSON без Markdown и без координат. Используй такую структуру:

{
  "title": "Название диаграммы",
  "participants": [
    { "id": "user", "name": "Пользователь", "kind": "actor" },
    { "id": "browser", "name": "Браузер", "kind": "object" },
    { "id": "api", "name": "API", "kind": "boundary" },
    { "id": "service", "name": "Сервис", "kind": "control" },
    { "id": "db", "name": "База данных", "kind": "entity" }
  ],
  "messages": [
    { "from": "user", "to": "browser", "label": "открывает страницу", "type": "sync" },
    { "from": "browser", "to": "api", "label": "запрашивает данные", "type": "sync" },
    { "from": "api", "to": "service", "label": "обрабатывает запрос", "type": "sync" },
    { "from": "service", "to": "db", "label": "читает данные", "type": "sync" },
    { "from": "db", "to": "service", "label": "данные", "type": "return" }
  ],
  "fragments": [
    { "type": "alt", "label": "[данные найдены] / [иначе]", "fromStep": 1, "toStep": 4, "lanes": ["browser", "service"] },
    { "type": "ref", "label": "Подробная проверка доступа (рис. 1)", "fromStep": 1, "toStep": 2, "lanes": ["api", "service"] }
  ],
  "sequences": [
    { "id": "access", "title": "Проверка доступа", "fromStep": 1, "toStep": 3, "lanes": ["browser", "service"] },
    { "id": "data", "title": "Получение данных", "fromStep": 3, "toStep": 4, "lanes": ["service", "db"] }
  ]
}

Правила:
- participants[].id должен быть уникальным и использоваться в messages[].from/to.
- kind: actor, object, boundary, control, entity.
- messages[].type: sync, async, return, create, destroy.
- messages идут сверху вниз в порядке массива.
- sync — сплошная линия с закрытым треугольником; async — сплошная линия с открытой стрелкой; return — пунктирная линия с открытой стрелкой.
- activation bar начинается на получателе синхронного вызова и заканчивается на ответном return к вызывающему участнику.
- fragments[].fromStep/toStep — индексы сообщений, которые попадают внутрь фрагмента.
- alt — альтернативные ветки, в label разделяй guard-условия через "/"; opt — необязательная ветка; loop — повтор; par — параллельные ветки; ref — ссылка на отдельную диаграмму.
- Не ставь несколько независимых fragments на один и тот же fromStep/toStep и те же lanes. Если это вложенная логика, сделай внешний фрагмент шире, а внутренний уже по диапазону/lanes.
- fragments с type="ref" рисуются как UML Interaction Use: рамка ref с названием другой диаграммы.
- sequences[] задаёт именованные диапазоны: редактор умеет показывать всю диаграмму, отдельный sequence или обзор с ref-блоками.
- sequences[] используй для декомпозиции большой диаграммы: в общей схеме можно показать ref-блоки, а каждый sequence открыть отдельно.
- coordinates/x/y не добавляй.

Описание процесса: [ВСТАВЬ ОПИСАНИЕ ПРОЦЕССА]`;

function SequenceInstructionModal({ onClose }: { onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const copyPrompt = () => {
    navigator.clipboard.writeText(SEQUENCE_AI_PROMPT).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  return (
    <div className="c4-modal-overlay" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="c4-modal" onClick={(event) => event.stopPropagation()}>
        <div className="c4-modal-header">
          <h2 className="c4-modal-title">Инструкция: UML Sequence</h2>
          <button type="button" className="c4-modal-close" onClick={onClose}>×</button>
        </div>
        <div className="c4-modal-body">
          <section className="c4-instr-section">
            <h3 className="c4-instr-h3">Ожидаемый JSON</h3>
            <ol className="c4-instr-steps">
              <li>JSON не содержит координат: редактор сам строит участников по горизонтали и сообщения по временной оси.</li>
              <li><code>participants</code> задают линии жизни, <code>messages</code> задают стрелки сверху вниз.</li>
              <li>Фрагменты <code>alt</code>, <code>loop</code>, <code>opt</code>, <code>par</code>, <code>ref</code> строятся поверх диапазона сообщений.</li>
              <li><code>sequences</code> задаёт именованные диапазоны сообщений: их можно смотреть отдельно или собрать обзор из <code>ref</code>-блоков.</li>
              <li>После генерации можно вручную двигать участников и смещать выбранные сообщения.</li>
            </ol>
          </section>

          <section className="c4-instr-section">
            <div className="c4-instr-section-header">
              <h3 className="c4-instr-h3">Промпт для ИИ</h3>
              <button type="button" className="btn btn-primary c4-copy-btn" onClick={copyPrompt}>{copied ? '✓ Скопировано' : 'Копировать'}</button>
            </div>
            <pre className="c4-instr-code">{SEQUENCE_AI_PROMPT}</pre>
          </section>

          <section className="c4-instr-section">
            <h3 className="c4-instr-h3">Поля</h3>
            <table className="c4-instr-table">
              <thead><tr><th>Поле</th><th>Тип / значения</th><th>Назначение</th></tr></thead>
              <tbody>
                <tr><td><code>title</code></td><td>string</td><td>Название диаграммы.</td></tr>
                <tr><td><code>participants[].id</code></td><td>string</td><td>Уникальный идентификатор участника.</td></tr>
                <tr><td><code>participants[].name</code></td><td>string</td><td>Подпись участника.</td></tr>
                <tr><td><code>participants[].kind</code></td><td><code>actor</code> | <code>object</code> | <code>boundary</code> | <code>control</code> | <code>entity</code></td><td>UML-тип участника.</td></tr>
                <tr><td><code>messages[].from/to</code></td><td>participant id</td><td>Источник и получатель сообщения.</td></tr>
                <tr><td><code>messages[].label</code></td><td>string</td><td>Подпись стрелки.</td></tr>
                <tr><td><code>messages[].type</code></td><td><code>sync</code> | <code>async</code> | <code>return</code> | <code>create</code> | <code>destroy</code></td><td>Тип сообщения и стиль стрелки.</td></tr>
                <tr><td><code>messages[].note</code></td><td>string?</td><td>Необязательная заметка рядом с сообщением.</td></tr>
                <tr><td><code>fragments[].type</code></td><td><code>alt</code> | <code>loop</code> | <code>opt</code> | <code>par</code> | <code>ref</code></td><td>Combined fragment.</td></tr>
                <tr><td><code>fragments[].fromStep/toStep</code></td><td>number</td><td>Диапазон сообщений по индексу.</td></tr>
                <tr><td><code>fragments[].lanes</code></td><td>id[]?</td><td>Левый и правый участник, между которыми рисуется фрагмент.</td></tr>
                <tr><td><code>sequences[].id</code></td><td>string</td><td>Уникальный ID отдельного сценария.</td></tr>
                <tr><td><code>sequences[].title</code></td><td>string</td><td>Название отдельной диаграммы или ref-блока.</td></tr>
                <tr><td><code>sequences[].fromStep/toStep</code></td><td>number</td><td>Диапазон сообщений, который можно показать отдельно.</td></tr>
                <tr><td><code>sequences[].lanes</code></td><td>id[]?</td><td>Участники, между которыми рисуется ref-блок в обзорном режиме.</td></tr>
              </tbody>
            </table>
          </section>

          <section className="c4-instr-section">
            <h3 className="c4-instr-h3">Нотация UML Sequence</h3>
            <ol className="c4-instr-steps">
              <li><strong>Участник / lifeline</strong>: каждый <code>participant</code> рисуется сверху, под ним идёт пунктирная линия жизни. Время читается сверху вниз.</li>
              <li><strong>Actor</strong>: внешняя роль или человек, который инициирует сценарий. Не используй actor для внутренних сервисов.</li>
              <li><strong>Object</strong>: обычный объект/модуль без специального стереотипа.</li>
              <li><strong>Boundary</strong>: граница системы, UI, API endpoint, adapter, controller на границе взаимодействия.</li>
              <li><strong>Control</strong>: управляющая логика, service/use-case/interactor, который координирует процесс.</li>
              <li><strong>Entity</strong>: доменная сущность, хранилище, база данных или объект состояния.</li>
              <li><strong>Sync message</strong>: синхронный вызов, вызывающий участник ждёт ответ. Обычно после него у получателя появляется activation bar.</li>
              <li><strong>Async message</strong>: асинхронная отправка события/команды, отправитель не ждёт немедленный ответ.</li>
              <li><strong>Return message</strong>: пунктирная стрелка ответа. Она должна возвращаться от получателя предыдущего вызова к вызывающему участнику.</li>
              <li><strong>Create / destroy</strong>: создание или уничтожение участника/объекта. Используй только когда это реально важно для сценария.</li>
              <li><strong>Activation bar</strong>: вертикальный прямоугольник активности. Он перекрывает только пунктир lifeline и показывает период выполнения вызова.</li>
              <li><strong>alt</strong>: взаимоисключающие ветки. В подписи указывай guard-условия, например <code>[успех] / [ошибка]</code>.</li>
              <li><strong>opt</strong>: необязательная ветка, эквивалент одного <code>if</code> без <code>else</code>.</li>
              <li><strong>loop</strong>: повторяемый участок, например <code>[для каждого ответа]</code> или <code>[пока статус pending]</code>.</li>
              <li><strong>par</strong>: параллельные ветки. Используй осторожно: сообщения внутри должны реально выполняться независимо.</li>
              <li><strong>ref</strong>: ссылка на отдельную диаграмму/sequence. Хорошо подходит для декомпозиции больших сценариев.</li>
              <li><strong>Не накладывай fragments</strong>: два фрагмента с одинаковыми <code>fromStep</code>, <code>toStep</code> и <code>lanes</code> означают неоднозначную модель. Сделай один внешним, второй внутренним, или вынеси один в <code>ref</code>.</li>
              <li><strong>Большие сценарии</strong>: выделяй <code>sequences</code>, чтобы можно было смотреть отдельный сценарий, всю диаграмму или обзор со схлопнутыми <code>ref</code>.</li>
            </ol>
          </section>
        </div>
      </div>
    </div>
  );
}

export default function SequenceDiagramPage() {
  const [jsonText, setJsonText] = useState(SAMPLE_JSON);
  const [settings, setSettings] = useState<SequenceSettings>(DEFAULT_SETTINGS);
  const [positionOverrides, setPositionOverrides] = useState<PositionOverrides>({});
  const [messageOffsets, setMessageOffsets] = useState<MessageOffsets>({});
  const [messageLabelOffsets, setMessageLabelOffsets] = useState<MessageLabelOffsets>({});
  const [selectedParticipantId, setSelectedParticipantId] = useState('user');
  const [selectedMessageKey, setSelectedMessageKey] = useState('');
  const [viewMode, setViewMode] = useState<SequenceViewMode>('full');
  const [collapseScope, setCollapseScope] = useState<RefCollapseScope>('custom');
  const [selectedSequenceId, setSelectedSequenceId] = useState('');
  const [selectedFragmentKey, setSelectedFragmentKey] = useState('');
  const [vt, setVt] = useState<ViewTransform>({ x: 24, y: 24, scale: 0.58 });
  const [panDrag, setPanDrag] = useState<{ mx0: number; my0: number; px0: number; py0: number } | null>(null);
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [leftWidth, setLeftWidth] = useState(360);
  const [rightWidth, setRightWidth] = useState(340);
  const [showInstructions, setShowInstructions] = useState(false);
  const [sidebarResize, setSidebarResize] = useState<{ side: SidebarResize; mx0: number; width0: number } | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const canvasRef = useRef<HTMLElement | null>(null);

  const parsed = useMemo(() => {
    try {
      const value = JSON.parse(jsonText);
      if (!isSequenceDocument(value)) return { doc: null, error: 'JSON должен содержать participants и messages.' };
      return { doc: value, error: '' };
    } catch (error) {
      return { doc: null, error: error instanceof Error ? error.message : 'Некорректный JSON.' };
    }
  }, [jsonText]);

  const visibleDoc = useMemo(
    () => (parsed.doc ? sequenceVisibleDoc(parsed.doc, viewMode, selectedSequenceId) : null),
    [parsed.doc, viewMode, selectedSequenceId]
  );
  const overview = useMemo(
    () => (parsed.doc ? sequenceOverviewDoc(parsed.doc, viewMode === 'refs' ? collapseScope : 'custom', selectedSequenceId, selectedFragmentKey) : null),
    [parsed.doc, viewMode, collapseScope, selectedSequenceId, selectedFragmentKey]
  );
  const renderDoc = viewMode === 'single' ? visibleDoc : overview?.doc ?? visibleDoc;

  const participants = useMemo(
    () => (visibleDoc ? normalizeParticipants(visibleDoc, settings, positionOverrides, sequenceBaseWidth(visibleDoc, settings)) : []),
    [visibleDoc, settings, positionOverrides]
  );
  const overviewLayout = useMemo(
    () => (parsed.doc && renderDoc && viewMode !== 'single'
      ? sequenceOverviewLayout(parsed.doc, renderDoc, settings, participants, overview?.sourceIndexes ?? [], messageOffsets, viewMode === 'refs' ? collapseScope : 'custom', selectedSequenceId, selectedFragmentKey)
      : null),
    [parsed.doc, renderDoc, settings, participants, overview?.sourceIndexes, messageOffsets, viewMode, collapseScope, selectedSequenceId, selectedFragmentKey]
  );
  const messageRows = overviewLayout?.messageRows ?? (renderDoc ? sequenceMessageRows(renderDoc, settings, participants, messageOffsets) : []);
  const refBlocks = overviewLayout?.refBlocks ?? [];
  const canvasSize = useMemo(
    () => (visibleDoc ? sequenceCanvasSize(visibleDoc, settings, participants, messageRows, refBlocks) : { w: MIN_CANVAS_W, h: MIN_CANVAS_H }),
    [visibleDoc, settings, participants, messageRows, refBlocks]
  );
  const selectedParticipant = participants.find((participant) => participant.id === selectedParticipantId) ?? participants[0];
  const selectedMessageIndex = renderDoc?.messages.findIndex((message, index) => messageKey(message, index) === selectedMessageKey) ?? -1;
  const selectedMessage = selectedMessageIndex >= 0 && renderDoc ? renderDoc.messages[selectedMessageIndex] : null;
  const selectedSequence = parsed.doc?.sequences?.find((sequence, index) => sequenceKey(sequence, index) === selectedSequenceId);
  const selectedFragmentIndex = parsed.doc?.fragments?.findIndex((fragment, index) => fragmentKey(fragment, index) === selectedFragmentKey) ?? -1;
  const selectedFragment = selectedFragmentIndex >= 0 ? parsed.doc?.fragments?.[selectedFragmentIndex] : null;
  const selectedMessageSourceIndex =
    viewMode === 'single'
      ? selectedMessageIndex + (selectedSequence?.fromStep ?? 0)
      : viewMode === 'refs'
        ? overview?.sourceIndexes[selectedMessageIndex] ?? selectedMessageIndex
        : selectedMessageIndex;
  const selectedLabelOffset = selectedMessageKey ? messageLabelOffsets[selectedMessageKey] ?? { x: 0, y: 0 } : { x: 0, y: 0 };

  const setSetting = (key: keyof SequenceSettings, value: number) => setSettings((prev) => ({ ...prev, [key]: value }));

  const mutateDoc = (updater: (doc: SequenceDocument) => void) => {
    if (!parsed.doc) return;
    const next = JSON.parse(JSON.stringify(parsed.doc)) as SequenceDocument;
    updater(next);
    setJsonText(JSON.stringify(next, null, 2));
  };

  const createSequence = () => {
    if (!parsed.doc) return;
    const baseId = `sequence-${(parsed.doc.sequences?.length ?? 0) + 1}`;
    const id = parsed.doc.sequences?.some((sequence) => sequence.id === baseId) ? `${baseId}-${Date.now().toString(36)}` : baseId;
    const nextSequence: SequenceSlice = {
      id,
      title: `Сценарий ${(parsed.doc.sequences?.length ?? 0) + 1}`,
      fromStep: 0,
      toStep: Math.max(0, Math.min(parsed.doc.messages.length - 1, 4)),
      lanes: parsed.doc.participants.slice(0, 2).map((participant) => participant.id),
    };
    mutateDoc((doc) => {
      doc.sequences = [...(doc.sequences ?? []), nextSequence];
    });
    setSelectedSequenceId(id);
    setViewMode('single');
  };

  const updateSequence = (patch: Partial<SequenceSlice>) => {
    if (!selectedSequenceId) return;
    mutateDoc((doc) => {
      const sequences = doc.sequences ?? [];
      const index = sequences.findIndex((sequence, sequenceIndex) => sequenceKey(sequence, sequenceIndex) === selectedSequenceId);
      if (index < 0) return;
      const current = sequences[index];
      const fromStep = patch.fromStep === undefined ? current.fromStep : clampSequenceStep(patch.fromStep, doc);
      const toStep = patch.toStep === undefined ? current.toStep : clampSequenceStep(patch.toStep, doc);
      sequences[index] = {
        ...current,
        ...patch,
        fromStep: Math.min(fromStep, toStep),
        toStep: Math.max(fromStep, toStep),
      };
      doc.sequences = sequences;
    });
  };

  const deleteSelectedSequence = () => {
    if (!selectedSequenceId) return;
    let nextSelected = '';
    mutateDoc((doc) => {
      const sequences = doc.sequences ?? [];
      const index = sequences.findIndex((sequence, sequenceIndex) => sequenceKey(sequence, sequenceIndex) === selectedSequenceId);
      if (index < 0) return;
      const nextSequences = sequences.filter((_, sequenceIndex) => sequenceIndex !== index);
      doc.sequences = nextSequences;
      const fallback = nextSequences[Math.max(0, index - 1)];
      nextSelected = fallback ? sequenceKey(fallback, Math.max(0, index - 1)) : '';
    });
    setSelectedSequenceId(nextSelected);
    if (!nextSelected) setViewMode('full');
  };

  const showSequenceAsRef = (scope: RefCollapseScope) => {
    setCollapseScope(scope);
    setViewMode('refs');
  };

  const toggleSequenceLane = (participantId: string) => {
    const currentLanes = selectedSequence?.lanes ?? [];
    updateSequence({
      lanes: currentLanes.includes(participantId)
        ? currentLanes.filter((id) => id !== participantId)
        : [...currentLanes, participantId],
    });
  };

  const createFragment = () => {
    if (!parsed.doc) return;
    const nextFragment: SequenceFragment = {
      type: 'alt',
      label: '[условие] / [иначе]',
      fromStep: 0,
      toStep: Math.max(0, Math.min(parsed.doc.messages.length - 1, 3)),
      lanes: parsed.doc.participants.slice(0, 2).map((participant) => participant.id),
      collapsed: false,
      refLabel: 'Подробный сценарий',
    };
    mutateDoc((doc) => {
      doc.fragments = [...(doc.fragments ?? []), nextFragment];
    });
    setSelectedFragmentKey(fragmentKey(nextFragment, parsed.doc.fragments?.length ?? 0));
  };

  const updateFragment = (patch: Partial<SequenceFragment>) => {
    if (selectedFragmentIndex < 0) return;
    mutateDoc((doc) => {
      const fragments = doc.fragments ?? [];
      const current = fragments[selectedFragmentIndex];
      if (!current) return;
      const fromStep = patch.fromStep === undefined ? current.fromStep : clampSequenceStep(patch.fromStep, doc);
      const toStep = patch.toStep === undefined ? current.toStep : clampSequenceStep(patch.toStep, doc);
      fragments[selectedFragmentIndex] = {
        ...current,
        ...patch,
        fromStep: Math.min(fromStep, toStep),
        toStep: Math.max(fromStep, toStep),
      };
      doc.fragments = fragments;
    });
  };

  const deleteSelectedFragment = () => {
    if (selectedFragmentIndex < 0) return;
    let nextSelected = '';
    mutateDoc((doc) => {
      const fragments = doc.fragments ?? [];
      const nextFragments = fragments.filter((_, index) => index !== selectedFragmentIndex);
      doc.fragments = nextFragments;
      const fallback = nextFragments[Math.max(0, selectedFragmentIndex - 1)];
      nextSelected = fallback ? fragmentKey(fallback, Math.max(0, selectedFragmentIndex - 1)) : '';
    });
    setSelectedFragmentKey(nextSelected);
  };

  const setAllFragmentsCollapsed = (collapsed: boolean) => {
    mutateDoc((doc) => {
      doc.fragments = (doc.fragments ?? []).map((fragment) => ({ ...fragment, collapsed }));
    });
  };

  const showFragmentAsRef = (scope: RefCollapseScope) => {
    setCollapseScope(scope);
    setViewMode('refs');
  };

  const toggleFragmentLane = (participantId: string) => {
    if (!selectedFragment) return;
    const currentLanes = selectedFragment.lanes ?? [];
    updateFragment({
      lanes: currentLanes.includes(participantId)
        ? currentLanes.filter((id) => id !== participantId)
        : [...currentLanes, participantId],
    });
  };

  useEffect(() => {
    const firstSequence = parsed.doc?.sequences?.[0];
    if (firstSequence && !selectedSequenceId) setSelectedSequenceId(sequenceKey(firstSequence, 0));
    if (!firstSequence && selectedSequenceId) setSelectedSequenceId('');
  }, [parsed.doc?.sequences, selectedSequenceId]);

  useEffect(() => {
    const firstFragment = parsed.doc?.fragments?.[0];
    if (firstFragment && !selectedFragmentKey) setSelectedFragmentKey(fragmentKey(firstFragment, 0));
    if (!firstFragment && selectedFragmentKey) setSelectedFragmentKey('');
  }, [parsed.doc?.fragments, selectedFragmentKey]);

  const fitToScreen = useCallback(() => {
    const container = canvasRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const scale = Math.min((rect.width - 80) / canvasSize.w, (rect.height - 80) / canvasSize.h, 2);
    setVt({ x: (rect.width - canvasSize.w * scale) / 2, y: (rect.height - canvasSize.h * scale) / 2, scale });
  }, [canvasSize]);

  useEffect(() => {
    if (!parsed.doc) return;
    const id = window.requestAnimationFrame(fitToScreen);
    return () => window.cancelAnimationFrame(id);
  }, [
    visibleDoc?.participants.length,
    visibleDoc?.messages.length,
    visibleDoc?.fragments?.length,
    refBlocks.length,
    viewMode,
    settings.participantWidth,
    settings.participantGap,
    settings.stepGap,
    settings.topGap,
    fitToScreen,
  ]);

  const handleBeginPan = useCallback((event: ReactMouseEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    const target = event.target as Element | null;
    if (target?.closest?.('.c4-node, .c4-relation')) return;
    setSelectedParticipantId('');
    setSelectedMessageKey('');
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
            <h1 className="app-title">UML Sequence</h1>
            <button type="button" className="btn btn-secondary c4-instr-btn" onClick={() => setShowInstructions(true)} title="Инструкция">?</button>
            <button type="button" className="sidebar-toggle-btn" onClick={() => setLeftOpen(false)} title="Скрыть левую панель">×</button>
          </div>
          <div className="sidebar-body c4-editor-body">
            <label className="field-label">sequence.json</label>
            <textarea className="schema-input c4-json-input" value={jsonText} onChange={(event) => setJsonText(event.target.value)} spellCheck={false} />
            <div className={`schema-status${parsed.error ? ' schema-status--error' : ''}`}>{parsed.error || `${participants.length} участников · ${renderDoc?.messages.length ?? 0} сообщений`}</div>
            <div className="c4-panel">
              <div className="control-header"><span className="control-label">Отображение</span></div>
              <label className="mini-field">
                <span className="mini-label">Режим</span>
                <select className="mini-select" value={viewMode} onChange={(event) => setViewMode(event.target.value as SequenceViewMode)}>
                  <option value="full">Вся диаграмма</option>
                  <option value="single">Отдельный sequence</option>
                  <option value="refs">Обзор ref</option>
                </select>
              </label>
              {viewMode === 'refs' && (
                <>
                  <label className="mini-field">
                    <span className="mini-label">Что схлопнуть</span>
                    <select className="mini-select" value={collapseScope} onChange={(event) => setCollapseScope(event.target.value as RefCollapseScope)}>
                      <option value="sequences">Все sequence</option>
                      <option value="fragments">Все fragments</option>
                      <option value="both">Sequence + fragments</option>
                      <option value="selectedSequence">Только выбранный sequence</option>
                      <option value="selectedFragment">Только выбранный fragment</option>
                      <option value="custom">Только вручную схлопнутые</option>
                    </select>
                  </label>
                  <div className="c4-json-guide">
                    Сейчас: <strong>{collapseScopeLabel(collapseScope)}</strong>. Остальные сообщения остаются на диаграмме, а выбранные диапазоны заменяются UML <code>ref</code>.
                  </div>
                </>
              )}
              {parsed.doc?.sequences?.length ? (
                <label className="mini-field">
                  <span className="mini-label">Sequence</span>
                  <select className="mini-select" value={selectedSequenceId} onChange={(event) => setSelectedSequenceId(event.target.value)}>
                    {parsed.doc.sequences.map((sequence, index) => <option key={sequenceKey(sequence, index)} value={sequenceKey(sequence, index)}>{sequence.title}</option>)}
                  </select>
                </label>
              ) : (
                <div className="c4-json-guide">Добавь <code>sequences</code>, чтобы включить отдельные сценарии и ref-обзор.</div>
              )}
            </div>
            {parsed.doc && (
              <div className="c4-panel">
                <div className="control-header"><span className="control-label">Сценарии</span></div>
                <div className="btn-row">
                  <button type="button" className="btn btn-secondary" onClick={createSequence}>Создать sequence</button>
                  <button type="button" className="btn btn-secondary" onClick={() => showSequenceAsRef('sequences')} disabled={!parsed.doc.sequences?.length}>Все sequence в ref</button>
                </div>
                {parsed.doc.sequences?.length ? (
                  <>
                    <label className="mini-field">
                      <span className="mini-label">Редактировать</span>
                      <select className="mini-select" value={selectedSequenceId} onChange={(event) => setSelectedSequenceId(event.target.value)}>
                        {parsed.doc.sequences.map((sequence, index) => <option key={sequenceKey(sequence, index)} value={sequenceKey(sequence, index)}>{sequence.title}</option>)}
                      </select>
                    </label>
                    {selectedSequence && (
                      <>
                        <label className="mini-field">
                          <span className="mini-label">Название</span>
                          <input className="mini-input" value={selectedSequence.title} onChange={(event) => updateSequence({ title: event.target.value })} />
                        </label>
                        <div className="custom-grid-row">
                          <label className="mini-field">
                            <span className="mini-label">Первое сообщение</span>
                            <select className="mini-select" value={selectedSequence.fromStep} onChange={(event) => updateSequence({ fromStep: Number(event.target.value) })}>
                              {parsed.doc.messages.map((message, index) => (
                                <option key={`from-${index}`} value={index}>{index}: {message.label || `${message.from} → ${message.to}`}</option>
                              ))}
                            </select>
                          </label>
                          <label className="mini-field">
                            <span className="mini-label">Последнее сообщение</span>
                            <select className="mini-select" value={selectedSequence.toStep} onChange={(event) => updateSequence({ toStep: Number(event.target.value) })}>
                              {parsed.doc.messages.map((message, index) => (
                                <option key={`to-${index}`} value={index}>{index}: {message.label || `${message.from} → ${message.to}`}</option>
                              ))}
                            </select>
                          </label>
                        </div>
                        <div className="mini-field">
                          <span className="mini-label">Участники ref</span>
                          <div className="c4-check-list">
                            {parsed.doc.participants.map((participant) => (
                              <label key={participant.id} className="c4-check-row">
                                <input
                                  type="checkbox"
                                  checked={(selectedSequence.lanes ?? []).includes(participant.id)}
                                  onChange={() => toggleSequenceLane(participant.id)}
                                />
                                <span>{participant.name}</span>
                              </label>
                            ))}
                          </div>
                        </div>
                        <div className="btn-row">
                          <button type="button" className="btn btn-primary" onClick={() => setViewMode('single')}>Показать sequence</button>
                          <button type="button" className="btn btn-secondary" onClick={() => showSequenceAsRef('selectedSequence')}>Только этот ref</button>
                          <button type="button" className="btn btn-secondary" onClick={deleteSelectedSequence}>Удалить</button>
                        </div>
                      </>
                    )}
                  </>
                ) : (
                  <div className="c4-json-guide">Создай первый sequence, выбери диапазон сообщений и участников. JSON обновится автоматически.</div>
                )}
              </div>
            )}
            {parsed.doc && (
              <div className="c4-panel">
                <div className="control-header"><span className="control-label">Фрагменты</span></div>
                <div className="btn-row">
                  <button type="button" className="btn btn-secondary" onClick={createFragment}>Создать fragment</button>
                  <button type="button" className="btn btn-secondary" onClick={() => showFragmentAsRef('fragments')} disabled={!parsed.doc.fragments?.length}>Все fragments в ref</button>
                </div>
                {parsed.doc.fragments?.length ? (
                  <>
                    <label className="mini-field">
                      <span className="mini-label">Редактировать</span>
                      <select className="mini-select" value={selectedFragmentKey} onChange={(event) => setSelectedFragmentKey(event.target.value)}>
                        {parsed.doc.fragments.map((fragment, index) => <option key={fragmentKey(fragment, index)} value={fragmentKey(fragment, index)}>{index}: {fragment.label || fragment.type}</option>)}
                      </select>
                    </label>
                    {selectedFragment && (
                      <>
                        <div className="custom-grid-row">
                          <label className="mini-field">
                            <span className="mini-label">Тип</span>
                            <select className="mini-select" value={selectedFragment.type} onChange={(event) => updateFragment({ type: event.target.value as SequenceFragment['type'] })}>
                              <option value="alt">alt</option>
                              <option value="loop">loop</option>
                              <option value="opt">opt</option>
                              <option value="par">par</option>
                              <option value="ref">ref</option>
                            </select>
                          </label>
                          <label className="mini-field">
                            <span className="mini-label">Вид</span>
                            <select className="mini-select" value={selectedFragment.collapsed || selectedFragment.type === 'ref' ? 'collapsed' : 'expanded'} onChange={(event) => updateFragment({ collapsed: event.target.value === 'collapsed' })}>
                              <option value="expanded">Развернут</option>
                              <option value="collapsed">Схлопнут ref</option>
                            </select>
                          </label>
                        </div>
                        <label className="mini-field">
                          <span className="mini-label">Подпись</span>
                          <input className="mini-input" value={selectedFragment.label} onChange={(event) => updateFragment({ label: event.target.value })} />
                        </label>
                        <label className="mini-field">
                          <span className="mini-label">Ref подпись</span>
                          <input className="mini-input" value={selectedFragment.refLabel ?? ''} onChange={(event) => updateFragment({ refLabel: event.target.value })} />
                        </label>
                        <div className="custom-grid-row">
                          <label className="mini-field">
                            <span className="mini-label">Первое сообщение</span>
                            <select className="mini-select" value={selectedFragment.fromStep} onChange={(event) => updateFragment({ fromStep: Number(event.target.value) })}>
                              {parsed.doc.messages.map((message, index) => <option key={`fragment-from-${index}`} value={index}>{index}: {message.label || `${message.from} → ${message.to}`}</option>)}
                            </select>
                          </label>
                          <label className="mini-field">
                            <span className="mini-label">Последнее сообщение</span>
                            <select className="mini-select" value={selectedFragment.toStep} onChange={(event) => updateFragment({ toStep: Number(event.target.value) })}>
                              {parsed.doc.messages.map((message, index) => <option key={`fragment-to-${index}`} value={index}>{index}: {message.label || `${message.from} → ${message.to}`}</option>)}
                            </select>
                          </label>
                        </div>
                        <div className="mini-field">
                          <span className="mini-label">Участники</span>
                          <div className="c4-check-list">
                            {parsed.doc.participants.map((participant) => (
                              <label key={participant.id} className="c4-check-row">
                                <input
                                  type="checkbox"
                                  checked={(selectedFragment.lanes ?? []).includes(participant.id)}
                                  onChange={() => toggleFragmentLane(participant.id)}
                                />
                                <span>{participant.name}</span>
                              </label>
                            ))}
                          </div>
                        </div>
                        <div className="btn-row">
                          <button type="button" className="btn btn-secondary" onClick={() => updateFragment({ collapsed: true })}>Схлопнуть вручную</button>
                          <button type="button" className="btn btn-secondary" onClick={() => showFragmentAsRef('selectedFragment')}>Только этот ref</button>
                          <button type="button" className="btn btn-primary" onClick={() => updateFragment({ collapsed: false })}>Развернуть</button>
                          <button type="button" className="btn btn-secondary" onClick={deleteSelectedFragment}>Удалить</button>
                        </div>
                      </>
                    )}
                    <div className="btn-row">
                      <button type="button" className="btn btn-secondary" onClick={() => setAllFragmentsCollapsed(true)}>Схлопнуть все вручную</button>
                      <button type="button" className="btn btn-secondary" onClick={() => setAllFragmentsCollapsed(false)}>Развернуть все</button>
                    </div>
                  </>
                ) : (
                  <div className="c4-json-guide">Создай fragment, выбери диапазон сообщений и при необходимости схлопни его в ref.</div>
                )}
              </div>
            )}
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
              <p>Только участники, сообщения и фрагменты. Координат нет: редактор сам строит UML Sequence по вертикальной временной оси.</p>
            </div>
          </div>
        </aside>
      ) : <button type="button" className="c4-rail-toggle c4-rail-toggle-left" onClick={() => setLeftOpen(true)}>JSON</button>}

      <main ref={canvasRef} className="c4-canvas-wrap" style={{ cursor: panDrag ? 'grabbing' : 'default' }}>
        <div className="c4-floating-controls"><button type="button" className="btn btn-secondary" onClick={fitToScreen}>Вписать</button></div>
        {renderDoc && (
          <div className="c4-stage">
            <SequenceDiagram
              doc={renderDoc}
              participants={participants}
              settings={settings}
              messageOffsets={messageOffsets}
              messageLabelOffsets={messageLabelOffsets}
              messageRows={messageRows}
              refBlocks={refBlocks}
              canvasSize={canvasSize}
              selectedParticipantId={selectedParticipantId}
              selectedMessageKey={selectedMessageKey}
              svgRef={svgRef}
              viewTransform={vt}
              onSelectParticipant={setSelectedParticipantId}
              onSelectMessage={setSelectedMessageKey}
              onSetMessageOffset={(key, offset) => setMessageOffsets((prev) => ({ ...prev, [key]: offset }))}
              onSetMessageLabelOffset={(key, offset) => setMessageLabelOffsets((prev) => ({ ...prev, [key]: offset }))}
              onMoveParticipant={(id, x, y) => setPositionOverrides((prev) => ({ ...prev, [id]: { x: Math.round(x), y: Math.round(y) } }))}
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
                ['participantSize', 'Участники', 9, 34],
                ['messageSize', 'Сообщения', 9, 30],
                ['noteSize', 'Фрагменты', 9, 26],
                ['participantWidth', 'Ширина', 90, 260],
                ['participantGap', 'Зазор X', 70, 320],
                ['stepGap', 'Шаг времени', 54, 180],
                ['topGap', 'Верхний отступ', 120, 260],
                ['lifelineStroke', 'Линии жизни', 1, 5],
              ] as const).map(([key, label, min, max]) => (
                <label key={key} className="c4-slider-row">
                  <span>{label}</span>
                  <input type="range" min={min} max={max} step={key === 'lifelineStroke' ? 0.1 : 1} value={settings[key]} onChange={(event) => setSetting(key, Number(event.target.value))} className="slider" />
                  <b>{settings[key]}</b>
                </label>
              ))}
            </div>
            {selectedParticipant && (
              <div className="c4-panel">
                <div className="control-header"><span className="control-label">Участник</span></div>
                <label className="mini-field"><span className="mini-label">Элемент</span><select className="mini-select" value={selectedParticipant.id} onChange={(event) => setSelectedParticipantId(event.target.value)}>{participants.map((participant) => <option key={participant.id} value={participant.id}>{participant.name}</option>)}</select></label>
                <label className="mini-field"><span className="mini-label">Название</span><input className="mini-input" value={selectedParticipant.name} onChange={(event) => mutateDoc((doc) => { const p = doc.participants.find((item) => item.id === selectedParticipant.id); if (p) p.name = event.target.value; })} /></label>
                <label className="mini-field"><span className="mini-label">Тип</span><select className="mini-select" value={selectedParticipant.kind} onChange={(event) => mutateDoc((doc) => { const p = doc.participants.find((item) => item.id === selectedParticipant.id); if (p) p.kind = event.target.value as ParticipantKind; })}><option value="actor">actor</option><option value="object">object</option><option value="boundary">boundary</option><option value="control">control</option><option value="entity">entity</option></select></label>
              </div>
            )}
            {parsed.doc && (
              <div className="c4-panel">
                <div className="control-header"><span className="control-label">Сообщения</span></div>
                <label className="mini-field"><span className="mini-label">Связь</span><select className="mini-select" value={selectedMessageKey} onChange={(event) => setSelectedMessageKey(event.target.value)}><option value="">Выберите сообщение</option>{renderDoc?.messages.map((message, index) => <option key={messageKey(message, index)} value={messageKey(message, index)}>{message.from} → {message.to}</option>)}</select></label>
                {selectedMessage && (
                  <>
                    <label className="mini-field"><span className="mini-label">Подпись</span><input className="mini-input" value={selectedMessage.label} onChange={(event) => mutateDoc((doc) => { doc.messages[selectedMessageSourceIndex].label = event.target.value; })} /></label>
                    <label className="mini-field"><span className="mini-label">Тип</span><select className="mini-select" value={selectedMessage.type ?? 'sync'} onChange={(event) => mutateDoc((doc) => { doc.messages[selectedMessageSourceIndex].type = event.target.value as MessageKind; })}><option value="sync">sync</option><option value="async">async</option><option value="return">return</option><option value="create">create</option><option value="destroy">destroy</option></select></label>
                    <div className="custom-grid-row">
                      <label className="mini-field"><span className="mini-label">От</span><select className="mini-select" value={selectedMessage.from} onChange={(event) => mutateDoc((doc) => { doc.messages[selectedMessageSourceIndex].from = event.target.value; })}>{participants.map((participant) => <option key={participant.id} value={participant.id}>{participant.name}</option>)}</select></label>
                      <label className="mini-field"><span className="mini-label">Кому</span><select className="mini-select" value={selectedMessage.to} onChange={(event) => mutateDoc((doc) => { doc.messages[selectedMessageSourceIndex].to = event.target.value; })}>{participants.map((participant) => <option key={participant.id} value={participant.id}>{participant.name}</option>)}</select></label>
                    </div>
                    <label className="c4-slider-row"><span>Смещение Y</span><input type="range" min={-80} max={80} value={messageOffsets[selectedMessageKey] ?? 0} onChange={(event) => setMessageOffsets((prev) => ({ ...prev, [selectedMessageKey]: Number(event.target.value) }))} className="slider" /><b>{messageOffsets[selectedMessageKey] ?? 0}</b></label>
                    <label className="c4-slider-row"><span>Подпись X</span><input type="range" min={-260} max={260} value={selectedLabelOffset.x} onChange={(event) => setMessageLabelOffsets((prev) => ({ ...prev, [selectedMessageKey]: { ...selectedLabelOffset, x: Number(event.target.value) } }))} className="slider" /><b>{selectedLabelOffset.x}</b></label>
                    <label className="c4-slider-row"><span>Подпись Y</span><input type="range" min={-160} max={160} value={selectedLabelOffset.y} onChange={(event) => setMessageLabelOffsets((prev) => ({ ...prev, [selectedMessageKey]: { ...selectedLabelOffset, y: Number(event.target.value) } }))} className="slider" /><b>{selectedLabelOffset.y}</b></label>
                    <div className="btn-row">
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => setMessageLabelOffsets((prev) => {
                          const next = { ...prev };
                          delete next[selectedMessageKey];
                          return next;
                        })}
                      >
                        Сбросить подпись
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </aside>
      ) : <button type="button" className="c4-rail-toggle c4-rail-toggle-right" onClick={() => setRightOpen(true)}>Настройки</button>}
      {showInstructions && <SequenceInstructionModal onClose={() => setShowInstructions(false)} />}
    </div>
  );
}
