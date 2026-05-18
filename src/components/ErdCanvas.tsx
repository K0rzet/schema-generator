import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  PrismaField,
  PrismaModel,
  ERDRelation,
  TableLayout,
  RelationEnd,
  LayoutPreset,
  LayoutGridOptions,
  ExportSettings,
} from '../types';

import {
  THEME_DEFAULT,
  type ErdTheme,
} from '../erdTheme';

const ErdThemeCtx = React.createContext<ErdTheme>(THEME_DEFAULT);
function useErdTheme(): ErdTheme {
  return React.useContext(ErdThemeCtx);
}

// ─── Layout constants (independent of fontSize) ──────────────────────────────
const LAYOUT_PADDING = 40;

// ─── Notation constants ───────────────────────────────────────────────────────
const N = {
  h: 8,    // half-height of crow's foot tines
  d1: 12,  // distance of crow's foot ankle / first bar from table edge
  d2: 21,  // distance of second symbol (bar / circle) from table edge
  r: 4.5,  // optional-circle radius
  bh: 9,   // bar half-height
};

// ─── Rendering helpers ────────────────────────────────────────────────────────
function tableWidth(fs: number) { return Math.round(fs * 17); }
function headerHeight(fs: number) { return Math.round(fs * 2.6); }
function rowHeight(fs: number) { return Math.round(fs * 2.1); }
function iconWidth(fs: number) { return Math.round(fs * 1.9); }
/** Fields drawn in the table body (optionally without relation-navigation rows). */
function displayFields(model: PrismaModel, showRelationFields: boolean): PrismaField[] {
  if (showRelationFields) return model.fields;
  return model.fields.filter((f) => !f.isRelation);
}

function tableHeight(model: PrismaModel, fs: number, showRelationFields = true): number {
  return headerHeight(fs) + displayFields(model, showRelationFields).length * rowHeight(fs);
}

// ─── Auto-layout ─────────────────────────────────────────────────────────────
function presetCols(preset: LayoutPreset, count: number): number {
  if (count <= 0) return 1;
  switch (preset) {
    case 'col1': return 1;
    case 'col2': return Math.min(2, count);
    case 'col3': return Math.min(3, count);
    case 'col4': return Math.min(4, count);
    case 'row':  return count;
    case '16:9': return Math.max(1, Math.min(count, Math.round(Math.sqrt(count * 16 / 9))));
    case '4:3':  return Math.max(1, Math.min(count, Math.round(Math.sqrt(count * 4 / 3))));
    case '9:16': return Math.max(1, Math.min(count, Math.round(Math.sqrt(count * 9 / 16))));
    case 'custom':
      return Math.min(4, Math.max(1, Math.ceil(Math.sqrt(count))));
    case 'auto':
    default:     return Math.min(4, Math.max(1, Math.ceil(Math.sqrt(count))));
  }
}

/** Effective column count for custom grid (respects max row count). */
function resolveCustomColumns(modelCount: number, wantCols: number, maxRows: number): number {
  const n = Math.max(1, modelCount);
  const wc = Math.max(1, Math.min(Math.round(wantCols), n));
  const mr = Math.max(1, Math.min(Math.round(maxRows), n));
  const minCols = Math.ceil(n / mr);
  return Math.min(n, Math.max(minCols, wc));
}

/** Default gaps for non-custom presets (and as minimum baseline for custom). */
function autoGapsForPreset(fs: number, tw: number, preset: LayoutPreset): { gapX: number; gapY: number } {
  const gapX =
    preset === 'row'
      ? Math.max(20, Math.round(tw * 0.06))
      : Math.max(28, Math.round(tw * 0.08));
  const gapY =
    preset === 'col1'
      ? Math.max(18, Math.round(fs * 2.2))
      : Math.max(24, Math.round(fs * 3.2));
  return { gapX, gapY };
}

/**
 * Compute table positions using the same width/height rules as rendering,
 * so large font sizes never overlap.
 * @param prev  Existing positions — pass [] to force a full reset.
 */
function computeAutoLayout(
  models: PrismaModel[],
  prev: TableLayout[],
  preset: LayoutPreset = 'auto',
  fontSize: number,
  showRelationFields: boolean,
  layoutGrid: LayoutGridOptions | null
): TableLayout[] {
  if (models.length === 0) return [];

  const fs = Math.max(1, fontSize);
  const tw = tableWidth(fs);
  const pad = Math.max(LAYOUT_PADDING, Math.round(fs * 2.2));

  const n = models.length;
  const cols =
    preset === 'custom' && layoutGrid
      ? resolveCustomColumns(n, layoutGrid.columns, layoutGrid.maxRows)
      : presetCols(preset, n);
  const numRows = Math.ceil(n / cols);

  const autoBase = autoGapsForPreset(fs, tw, 'auto');
  let gapX: number;
  let gapY: number;
  if (preset === 'custom' && layoutGrid) {
    gapX =
      layoutGrid.gapX > 0 ? Math.max(8, Math.round(layoutGrid.gapX)) : autoBase.gapX;
    gapY =
      layoutGrid.gapY > 0 ? Math.max(8, Math.round(layoutGrid.gapY)) : autoBase.gapY;
  } else {
    const g = autoGapsForPreset(fs, tw, preset);
    gapX = g.gapX;
    gapY = g.gapY;
  }

  const rowHeights: number[] = new Array(numRows).fill(0);
  models.forEach((m, i) => {
    const r = Math.floor(i / cols);
    const h = tableHeight(m, fs, showRelationFields);
    if (h > rowHeights[r]) rowHeights[r] = h;
  });

  const rowY: number[] = [pad];
  for (let r = 1; r < numRows; r++) {
    rowY[r] = rowY[r - 1] + rowHeights[r - 1] + gapY;
  }

  return models.map((model, i) => {
    // Only reuse existing position if prev is non-empty (incremental update)
    if (prev.length > 0) {
      const existing = prev.find((p) => p.model.name === model.name);
      if (existing) return { ...existing, model };
    }
    const col = i % cols;
    const row = Math.floor(i / cols);
    return { model, x: pad + col * (tw + gapX), y: rowY[row] };
  });
}

// ─── Connection path builders ─────────────────────────────────────────────────
function bezierPath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.abs(x2 - x1);
  const cp = Math.max(60, dx * 0.5);
  const cx1 = x1 + (x2 >= x1 ? cp : -cp);
  const cx2 = x2 + (x2 >= x1 ? -cp : cp);
  return `M ${x1} ${y1} C ${cx1} ${y1} ${cx2} ${y2} ${x2} ${y2}`;
}

function straightPath(x1: number, y1: number, x2: number, y2: number): string {
  const midX = (x1 + x2) / 2;
  return `M ${x1} ${y1} H ${midX} V ${y2} H ${x2}`;
}

// ─── Crow's foot notation component ──────────────────────────────────────────
/**
 * Draws the IE crow's foot notation at one endpoint of a connection.
 * sign = +1: symbols extend to the RIGHT from (x,y) — connection exits rightward
 * sign = -1: symbols extend to the LEFT                — connection exits leftward
 *
 * Symbol layout (reading from table edge outward):
 *   zero-or-many  o<   crow's foot at d1, circle at d2
 *   one-or-many   |<   crow's foot at d1, bar at d2
 *   exactly-one   ||   bar at d1, bar at d2
 *   zero-or-one   |o   bar at d1, circle at d2
 */
interface NotationProps {
  x: number;
  y: number;
  sign: 1 | -1;
  end: RelationEnd;
  stroke: string;
}
const Notation: React.FC<NotationProps> = ({ x, y, sign: sl, end, stroke }) => {
  const { h, d1, d2, r, bh } = N;
  const t = useErdTheme();

  if (end === 'exactly-one') {
    return (
      <g stroke={stroke} strokeWidth={1.6} fill="none" strokeLinecap="round">
        <line x1={x + sl * d1} y1={y - bh} x2={x + sl * d1} y2={y + bh} />
        <line x1={x + sl * d2} y1={y - bh} x2={x + sl * d2} y2={y + bh} />
      </g>
    );
  }

  if (end === 'zero-or-one') {
    return (
      <g stroke={stroke} strokeWidth={1.6} fill="none" strokeLinecap="round">
        <line x1={x + sl * d1} y1={y - bh} x2={x + sl * d1} y2={y + bh} />
        <circle cx={x + sl * d2} cy={y} r={r} fill={t.canvas} />
      </g>
    );
  }

  if (end === 'one-or-many') {
    return (
      <g stroke={stroke} strokeWidth={1.6} fill="none" strokeLinecap="round">
        {/* crow's foot: two tines from ankle to foot spread */}
        <line x1={x + sl * d1} y1={y} x2={x} y2={y - h} />
        <line x1={x + sl * d1} y1={y} x2={x} y2={y + h} />
        {/* mandatory bar */}
        <line x1={x + sl * d2} y1={y - bh} x2={x + sl * d2} y2={y + bh} />
      </g>
    );
  }

  // zero-or-many
  return (
    <g stroke={stroke} strokeWidth={1.6} fill="none" strokeLinecap="round">
      <line x1={x + sl * d1} y1={y} x2={x} y2={y - h} />
      <line x1={x + sl * d1} y1={y} x2={x} y2={y + h} />
      <circle cx={x + sl * d2} cy={y} r={r} fill={t.canvas} />
    </g>
  );
};

// ─── Download helper ──────────────────────────────────────────────────────────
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

function sanitizeExportBgColor(hex: string, fallback: string): string {
  const t = hex.trim();
  if (/^#[0-9A-Fa-f]{6}$/.test(t)) return t;
  if (/^#[0-9A-Fa-f]{3}$/.test(t))
    return `#${t[1]}${t[1]}${t[2]}${t[2]}${t[3]}${t[3]}`;
  return fallback;
}

// ─── Public handle ────────────────────────────────────────────────────────────
export interface ErdCanvasHandle {
  exportSvg(): void;
  exportPng(): void;
  fitToScreen(): void;
}

export type ConnectionStyle = 'rounded' | 'straight';

const DEFAULT_EXPORT_SETTINGS: ExportSettings = {
  transparentBackground: false,
  backgroundColor: '#eef2f7',
  padding: 0,
  pngScale: 2,
};

interface ErdCanvasProps {
  models: PrismaModel[];
  relations: ERDRelation[];
  fontSize: number;
  connectionStyle: ConnectionStyle;
  layoutPreset: LayoutPreset;
  /** Increment to force a full layout reset with current preset */
  layoutKey: number;
  /** When false, hide relation navigation fields (grey italic `User`, `Post[]`, …) */
  showRelationFields: boolean;
  /** Used when layoutPreset === 'custom' */
  layoutGrid: LayoutGridOptions;
  /** Export options; if omitted, defaults are used */
  exportSettings?: ExportSettings;
  /** Цветовая тема диаграммы */
  theme?: ErdTheme;
}

// ─── Table sub-component ──────────────────────────────────────────────────────
interface ErdTableProps {
  layout: TableLayout;
  index: number;
  fontSize: number;
  fkFields: Set<string>;
  showRelationFields: boolean;
  onMouseDown: (e: React.MouseEvent, idx: number) => void;
  dragging: boolean;
}

const ErdTable: React.FC<ErdTableProps> = ({
  layout, index, fontSize: fs, fkFields, showRelationFields, onMouseDown, dragging,
}) => {
  const t = useErdTheme();
  const { model, x, y } = layout;
  const tw = tableWidth(fs);
  const hh = headerHeight(fs);
  const rh = rowHeight(fs);
  const fields = displayFields(model, showRelationFields);
  const th = hh + fields.length * rh;
  const iw = iconWidth(fs);
  const nameX = iw + Math.round(fs * 0.5);

  return (
    <g
      transform={`translate(${x},${y})`}
      onMouseDown={(e) => onMouseDown(e, index)}
      style={{ cursor: dragging ? 'grabbing' : 'grab' }}
    >
      {t.tableShadow !== 'none' && (
        <rect x={3} y={4} width={tw} height={th} rx={6} fill={t.tableShadow} />
      )}
      {/* Outer border */}
      <rect x={0} y={0} width={tw} height={th} rx={6} fill={t.tableBorder} />
      {/* Header */}
      <rect x={1} y={1} width={tw - 2} height={hh} rx={5} fill={t.tableHeader} />
      <rect x={1} y={hh - 4} width={tw - 2} height={4} fill={t.tableHeader} />
      {/* Body */}
      <rect x={1} y={hh} width={tw - 2} height={th - hh - 1} fill={t.rowBg} />
      <rect x={1} y={th - 6} width={tw - 2} height={5} fill={t.rowBg} />
      <rect x={1} y={th - 5} width={tw - 2} height={4} fill={t.rowBg} />

      {/* Model name */}
      <text
        x={tw / 2} y={hh / 2 + 1}
        textAnchor="middle" dominantBaseline="central"
        fill={t.tableHeaderText} fontSize={fs + 1} fontWeight="700"
        fontFamily="Inter, ui-sans-serif, system-ui, sans-serif"
        style={{ pointerEvents: 'none', userSelect: 'none' }}
      >
        {model.name}
      </text>

      {/* Field rows */}
      {fields.map((field, fi) => {
        const fy = hh + fi * rh;
        const isPk = field.isPrimary;
        const isFk = fkFields.has(field.name);
        const isVirt = field.isRelation && !isPk && !isFk;
        const isLast = fi === fields.length - 1;
        const rowFill = isPk ? t.rowPk : isFk ? t.rowFk : fi % 2 === 0 ? t.rowBg : t.rowAlt;
        const icoBg = isPk ? t.iconPkBg : isFk ? t.iconFkBg : t.iconVirtBg;
        const icoText = isPk ? t.iconPkText : isFk ? t.iconFkText : t.iconVirtText;
        const icoLabel = isPk ? 'PK' : isFk ? 'FK' : isVirt ? '→' : '';

        return (
          <g key={field.name}>
            <rect x={1} y={fy} width={tw - 2} height={rh} fill={rowFill}
              rx={isLast ? 5 : 0} ry={isLast ? 5 : 0} />
            {isLast && <rect x={1} y={fy} width={tw - 2} height={rh - 5} fill={rowFill} />}
            <rect x={1} y={fy} width={iw} height={rh} fill={icoBg} />
            {icoLabel && (
              <text
                x={1 + iw / 2} y={fy + rh / 2}
                textAnchor="middle" dominantBaseline="central"
                fill={icoText} fontSize={Math.round(fs * 0.68)} fontWeight="700"
                fontFamily="Inter, ui-sans-serif, sans-serif"
                style={{ pointerEvents: 'none', userSelect: 'none' }}
              >
                {icoLabel}
              </text>
            )}
            {fi > 0 && (
              <line x1={1} y1={fy} x2={tw - 1} y2={fy} stroke={t.rowDivider} strokeWidth={0.5} />
            )}
            <line x1={iw + 1} y1={fy} x2={iw + 1} y2={fy + rh} stroke={t.rowDivider} strokeWidth={0.5} />
            <text
              x={nameX} y={fy + rh / 2}
              dominantBaseline="central"
              fill={isVirt ? t.fieldNameVirt : t.fieldName}
              fontSize={fs}
              fontStyle={isVirt ? 'italic' : 'normal'}
              fontFamily="Inter, ui-sans-serif, sans-serif"
              style={{ pointerEvents: 'none', userSelect: 'none' }}
            >
              {field.name}{field.isOptional ? '?' : ''}
            </text>
            <text
              x={tw - 7} y={fy + rh / 2}
              textAnchor="end" dominantBaseline="central"
              fill={t.fieldType}
              fontSize={Math.round(fs * 0.8)}
              fontStyle="italic"
              fontFamily="Inter, ui-sans-serif, sans-serif"
              style={{ pointerEvents: 'none', userSelect: 'none' }}
            >
              {field.type}{field.isList ? '[]' : ''}
            </text>
          </g>
        );
      })}
    </g>
  );
};

/** Y coordinate (canvas space) of horizontal anchor for a field row on a table */
function rowAnchorY(
  l: TableLayout,
  fieldName: string,
  fs: number,
  showRelationFields: boolean
): number {
  const hh = headerHeight(fs);
  const rh = rowHeight(fs);
  const rows = displayFields(l.model, showRelationFields);
  const ix = rows.findIndex((f) => f.name === fieldName);
  if (ix >= 0) return l.y + hh + ix * rh + rh / 2;
  if (l.model.fields.some((f) => f.name === fieldName)) {
    if (rows.length === 0) return l.y + hh / 2;
    return l.y + hh + (rows.length * rh) / 2;
  }
  return l.y + tableHeight(l.model, fs, showRelationFields) / 2;
}

// ─── Connection sub-component ─────────────────────────────────────────────────
interface ConnPathProps {
  rel: ERDRelation;
  layouts: TableLayout[];
  fontSize: number;
  style: ConnectionStyle;
  showRelationFields: boolean;
}

const ConnPath: React.FC<ConnPathProps> = ({
  rel, layouts, fontSize: fs, style, showRelationFields,
}) => {
  const t = useErdTheme();
  const fromL = layouts.find((l) => l.model.name === rel.fromModel);
  const toL = layouts.find((l) => l.model.name === rel.toModel);
  if (!fromL || !toL) return null;

  const tw = tableWidth(fs);

  const fromFY = rowAnchorY(fromL, rel.fromField, fs, showRelationFields);
  const toFY = rowAnchorY(toL, rel.toField, fs, showRelationFields);

  const fromCX = fromL.x + tw / 2;
  const toCX = toL.x + tw / 2;

  // Determine exit/entry sides
  const goRight = fromCX <= toCX;
  const fromX = goRight ? fromL.x + tw : fromL.x;
  const toX = goRight ? toL.x : toL.x + tw;
  const fromSign = goRight ? 1 : -1 as 1 | -1;
  const toSign = (goRight ? -1 : 1) as 1 | -1;

  const d = style === 'rounded'
    ? bezierPath(fromX, fromFY, toX, toFY)
    : straightPath(fromX, fromFY, toX, toFY);

  return (
    <g>
      {t.connGlow !== 'none' && (
        <path d={d} fill="none" stroke={t.connGlow} strokeWidth={4}
          strokeLinejoin={style === 'straight' ? 'miter' : 'round'} />
      )}
      <path d={d} fill="none" stroke={t.connection} strokeWidth={1.8}
        strokeLinejoin={style === 'straight' ? 'miter' : 'round'} />
      <Notation x={fromX} y={fromFY} sign={fromSign} end={rel.fromEnd} stroke={t.connection} />
      <Notation x={toX} y={toFY} sign={toSign} end={rel.toEnd} stroke={t.connection} />
    </g>
  );
};

// ─── Main component ───────────────────────────────────────────────────────────
const ErdCanvas = React.forwardRef<ErdCanvasHandle, ErdCanvasProps>(
  function ErdCanvas(
    {
      models,
      relations,
      fontSize,
      connectionStyle,
      layoutPreset,
      layoutKey,
      showRelationFields,
      layoutGrid,
      exportSettings: exportSettingsProp,
      theme = THEME_DEFAULT,
    },
    ref
  ) {
    const exportOpts: ExportSettings = {
      ...DEFAULT_EXPORT_SETTINGS,
      ...(exportSettingsProp ?? {}),
    };

    const [layouts, setLayouts] = useState<TableLayout[]>([]);
    const [vt, setVt] = useState({ x: 40, y: 40, scale: 1 });

    type DragState =
      | { kind: 'table'; idx: number; mx0: number; my0: number; tx0: number; ty0: number }
      | { kind: 'pan'; mx0: number; my0: number; px0: number; py0: number };
    const [drag, setDrag] = useState<DragState | null>(null);

    const svgEl = useRef<SVGSVGElement>(null);
    const containerEl = useRef<HTMLDivElement>(null);

    // Keep stable refs so effects don't go stale
    const modelsRef = useRef(models);
    const presetRef = useRef(layoutPreset);
    const fontSizeRef = useRef(fontSize);
    const showRelRef = useRef(showRelationFields);
    const layoutGridRef = useRef(layoutGrid);
    modelsRef.current = models;
    presetRef.current = layoutPreset;
    fontSizeRef.current = fontSize;
    showRelRef.current = showRelationFields;
    layoutGridRef.current = layoutGrid;

    const gridArg = (): LayoutGridOptions | null =>
      presetRef.current === 'custom' ? layoutGridRef.current : null;

    // Incremental: preserve existing positions, place new tables with current preset
    useEffect(() => {
      setLayouts((prev) =>
        computeAutoLayout(
          models,
          prev,
          presetRef.current,
          fontSizeRef.current,
          showRelRef.current,
          gridArg()
        )
      );
    }, [models]);

    // Full reset: triggered by layoutKey change (preset change or manual "Re-layout" click)
    useEffect(() => {
      setLayouts(
        computeAutoLayout(
          modelsRef.current,
          [],
          presetRef.current,
          fontSizeRef.current,
          showRelRef.current,
          gridArg()
        )
      );
    }, [layoutKey]);

    // Full relayout when font size changes (debounced — slider can move quickly)
    useEffect(() => {
      const t = window.setTimeout(() => {
        setLayouts(
          computeAutoLayout(
            modelsRef.current,
            [],
            presetRef.current,
            fontSize,
            showRelRef.current,
            presetRef.current === 'custom' ? layoutGridRef.current : null
          )
        );
      }, 120);
      return () => clearTimeout(t);
    }, [fontSize]);

    // Table heights change — reflow when toggling relation-field visibility
    useEffect(() => {
      setLayouts(
        computeAutoLayout(
          modelsRef.current,
          [],
          presetRef.current,
          fontSizeRef.current,
          showRelationFields,
          gridArg()
        )
      );
    }, [showRelationFields]);

    // Custom grid numbers / gaps
    useEffect(() => {
      if (layoutPreset !== 'custom') return;
      setLayouts(
        computeAutoLayout(
          modelsRef.current,
          [],
          'custom',
          fontSizeRef.current,
          showRelRef.current,
          layoutGrid
        )
      );
    }, [
      layoutPreset,
      layoutGrid.columns,
      layoutGrid.maxRows,
      layoutGrid.gapX,
      layoutGrid.gapY,
    ]);

    // ── Bounding box ────────────────────────────────────────────────────────
    const getBBox = useCallback(() => {
      if (layouts.length === 0) return { x: 0, y: 0, w: 800, h: 600 };
      const tw = tableWidth(fontSize);
      const pad = LAYOUT_PADDING + 30; // extra room for notation
      const xmin = Math.min(...layouts.map((l) => l.x)) - pad;
      const ymin = Math.min(...layouts.map((l) => l.y)) - pad;
      const xmax = Math.max(...layouts.map((l) => l.x + tw)) + pad;
      const ymax =
        Math.max(...layouts.map((l) => l.y + tableHeight(l.model, fontSize, showRelationFields))) + pad;
      return { x: xmin, y: ymin, w: xmax - xmin, h: ymax - ymin };
    }, [layouts, fontSize, showRelationFields]);

    // ── Fit to screen ───────────────────────────────────────────────────────
    const fitToScreen = useCallback(() => {
      const container = containerEl.current;
      if (!container || layouts.length === 0) return;
      const rect = container.getBoundingClientRect();
      const { x, y, w, h } = getBBox();
      const scale = Math.min((rect.width - 80) / w, (rect.height - 80) / h, 2);
      setVt({
        x: (rect.width - w * scale) / 2 - x * scale,
        y: (rect.height - h * scale) / 2 - y * scale,
        scale,
      });
    }, [layouts, getBBox]);

    const getExportRect = useCallback(() => {
      const b = getBBox();
      const pad = Math.max(0, Math.round(exportOpts.padding));
      return { x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad };
    }, [getBBox, exportOpts.padding]);

    // ── Export helpers ──────────────────────────────────────────────────────
    const buildExportClone = useCallback((): { clone: SVGSVGElement; w: number; h: number } | null => {
      const svg = svgEl.current;
      if (!svg) return null;
      const { x: ex, y: ey, w: ew, h: eh } = getExportRect();
      const clone = svg.cloneNode(true) as SVGSVGElement;
      clone.setAttribute('width', String(Math.ceil(ew)));
      clone.setAttribute('height', String(Math.ceil(eh)));
      clone.setAttribute('viewBox', `${ex} ${ey} ${ew} ${eh}`);
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');

      clone.querySelector('defs')?.remove();

      const mainG = Array.from(clone.children).find(
        (el) => el.tagName.toLowerCase() === 'g'
      ) as SVGGElement | undefined;
      if (mainG) mainG.setAttribute('transform', '');

      const bgRect = Array.from(clone.children).find(
        (el) => el.tagName.toLowerCase() === 'rect'
      ) as SVGRectElement | undefined;
      if (bgRect) {
        const fill = exportOpts.transparentBackground
          ? 'none'
          : sanitizeExportBgColor(exportOpts.backgroundColor, theme.canvas);
        bgRect.setAttribute('fill', fill);
        bgRect.setAttribute('x', String(ex));
        bgRect.setAttribute('y', String(ey));
        bgRect.setAttribute('width', String(ew));
        bgRect.setAttribute('height', String(eh));
      }

      return { clone, w: ew, h: eh };
    }, [getExportRect, exportOpts.transparentBackground, exportOpts.backgroundColor, theme.canvas]);

    const exportSvg = useCallback(() => {
      const pack = buildExportClone();
      if (!pack) return;
      const blob = new Blob([new XMLSerializer().serializeToString(pack.clone)], {
        type: 'image/svg+xml;charset=utf-8',
      });
      downloadBlob(blob, 'erd-schema.svg');
    }, [buildExportClone]);

    const exportPng = useCallback(() => {
      const pack = buildExportClone();
      if (!pack) return;
      const { clone, w, h } = pack;
      const blob = new Blob([new XMLSerializer().serializeToString(clone)], {
        type: 'image/svg+xml;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        const scale = Math.max(1, Math.min(4, Math.round(exportOpts.pngScale)));
        const cw = Math.ceil(w);
        const ch = Math.ceil(h);
        const canvas = document.createElement('canvas');
        canvas.width = cw * scale;
        canvas.height = ch * scale;
        const ctx = canvas.getContext('2d')!;
        ctx.scale(scale, scale);
        if (exportOpts.transparentBackground) {
          ctx.clearRect(0, 0, cw, ch);
        } else {
          ctx.fillStyle = sanitizeExportBgColor(exportOpts.backgroundColor, theme.canvas);
          ctx.fillRect(0, 0, cw, ch);
        }
        ctx.drawImage(img, 0, 0);
        URL.revokeObjectURL(url);
        canvas.toBlob((pb) => { if (pb) downloadBlob(pb, 'erd-schema.png'); }, 'image/png');
      };
      img.onerror = () => URL.revokeObjectURL(url);
      img.src = url;
    }, [buildExportClone, exportOpts.transparentBackground, exportOpts.backgroundColor, exportOpts.pngScale, theme.canvas]);

    React.useImperativeHandle(ref, () => ({ exportSvg, exportPng, fitToScreen }));

    // ── FK field set per model ───────────────────────────────────────────────
    const fkMap = React.useMemo(() => {
      const map = new Map<string, Set<string>>();
      for (const rel of relations) {
        if (!map.has(rel.fromModel)) map.set(rel.fromModel, new Set());
        map.get(rel.fromModel)!.add(rel.fromField);
      }
      return map;
    }, [relations]);

    // ── Mouse interactions ───────────────────────────────────────────────────
    const handleTableMouseDown = useCallback(
      (e: React.MouseEvent, idx: number) => {
        e.preventDefault();
        e.stopPropagation();
        setDrag({ kind: 'table', idx, mx0: e.clientX, my0: e.clientY, tx0: layouts[idx].x, ty0: layouts[idx].y });
      },
      [layouts]
    );

    const handleBgMouseDown = useCallback(
      (e: React.MouseEvent) => {
        if (e.button !== 0) return;
        setDrag({ kind: 'pan', mx0: e.clientX, my0: e.clientY, px0: vt.x, py0: vt.y });
      },
      [vt.x, vt.y]
    );

    useEffect(() => {
      const onMove = (e: MouseEvent) => {
        if (!drag) return;
        if (drag.kind === 'table') {
          const dx = (e.clientX - drag.mx0) / vt.scale;
          const dy = (e.clientY - drag.my0) / vt.scale;
          setLayouts((prev) =>
            prev.map((l, i) => (i === drag.idx ? { ...l, x: drag.tx0 + dx, y: drag.ty0 + dy } : l))
          );
        } else {
          setVt((v) => ({ ...v, x: drag.px0 + (e.clientX - drag.mx0), y: drag.py0 + (e.clientY - drag.my0) }));
        }
      };
      const onUp = () => setDrag(null);
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
      return () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
    }, [drag, vt.scale]);

    useEffect(() => {
      const el = containerEl.current;
      if (!el) return;
      const onWheel = (e: WheelEvent) => {
        e.preventDefault();
        const rect = el.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
        setVt((v) => {
          const ns = Math.max(0.1, Math.min(5, v.scale * factor));
          return { x: mx - (mx - v.x) * (ns / v.scale), y: my - (my - v.y) * (ns / v.scale), scale: ns };
        });
      };
      el.addEventListener('wheel', onWheel, { passive: false });
      return () => el.removeEventListener('wheel', onWheel);
    }, []);

    // ── Render ───────────────────────────────────────────────────────────────
    return (
      <ErdThemeCtx.Provider value={theme}>
      <div
        ref={containerEl}
        style={{
          width: '100%', height: '100%', overflow: 'hidden',
          background: theme.canvas,
          cursor: drag?.kind === 'pan' ? 'grabbing' : 'default',
          userSelect: 'none', position: 'relative',
        }}
        onMouseDown={handleBgMouseDown}
      >
        <svg ref={svgEl} width="100%" height="100%" style={{ display: 'block' }}>
          <rect width="100%" height="100%" fill={theme.canvas} />
          <defs>
            <pattern id="erd-grid" width="24" height="24" patternUnits="userSpaceOnUse">
              <path d="M 24 0 L 0 0 0 24" fill="none" stroke={theme.grid} strokeWidth="0.5" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#erd-grid)" />

          <g transform={`translate(${vt.x},${vt.y}) scale(${vt.scale})`}>
            {/* Connections behind tables */}
            {relations.map((rel, i) => (
              <ConnPath
                key={i}
                rel={rel}
                layouts={layouts}
                fontSize={fontSize}
                style={connectionStyle}
                showRelationFields={showRelationFields}
              />
            ))}
            {/* Tables */}
            {layouts.map((layout, i) => (
              <ErdTable
                key={layout.model.name}
                layout={layout}
                index={i}
                fontSize={fontSize}
                fkFields={fkMap.get(layout.model.name) ?? new Set()}
                showRelationFields={showRelationFields}
                onMouseDown={handleTableMouseDown}
                dragging={drag?.kind === 'table' && drag.idx === i}
              />
            ))}
          </g>
        </svg>

        {/* Zoom indicator */}
        <div style={{
          position: 'absolute', bottom: 12, right: 16,
          fontSize: 11, color: theme.fieldType,
          background: theme.rowBg, borderRadius: 4,
          padding: '3px 8px', pointerEvents: 'none',
          opacity: 0.95,
          border: `1px solid ${theme.rowDivider}`,
        }}>
          {Math.round(vt.scale * 100)}%
        </div>

        {/* Notation legend */}
        <NotationLegend />
      </div>
      </ErdThemeCtx.Provider>
    );
  }
);

ErdCanvas.displayName = 'ErdCanvas';
export default ErdCanvas;

// ─── Notation legend ──────────────────────────────────────────────────────────
const LEGEND_ITEMS: { end: RelationEnd; label: string }[] = [
  { end: 'exactly-one', label: 'Ровно один' },
  { end: 'zero-or-one', label: 'Ноль или один' },
  { end: 'one-or-many', label: 'Один или много' },
  { end: 'zero-or-many', label: 'Ноль или много' },
];

function LegendNotation({ end }: { end: RelationEnd }) {
  const { h, d1, d2, r, bh } = N;
  const t = useErdTheme();
  const x = 26, y = 10, sl = 1 as 1 | -1;

  if (end === 'exactly-one') return (
    <g stroke={t.connection} strokeWidth={1.4} fill="none" strokeLinecap="round">
      <line x1={2} y1={y} x2={x + d2 + 4} y2={y} />
      <line x1={x + sl * d1} y1={y - bh} x2={x + sl * d1} y2={y + bh} />
      <line x1={x + sl * d2} y1={y - bh} x2={x + sl * d2} y2={y + bh} />
    </g>
  );
  if (end === 'zero-or-one') return (
    <g stroke={t.connection} strokeWidth={1.4} fill="none" strokeLinecap="round">
      <line x1={2} y1={y} x2={x + d2 + r + 2} y2={y} />
      <line x1={x + sl * d1} y1={y - bh} x2={x + sl * d1} y2={y + bh} />
      <circle cx={x + sl * d2} cy={y} r={r} fill={t.canvas} />
    </g>
  );
  if (end === 'one-or-many') return (
    <g stroke={t.connection} strokeWidth={1.4} fill="none" strokeLinecap="round">
      <line x1={2} y1={y} x2={x + d2 + 4} y2={y} />
      <line x1={x + sl * d1} y1={y} x2={x} y2={y - h} />
      <line x1={x + sl * d1} y1={y} x2={x} y2={y + h} />
      <line x1={x + sl * d2} y1={y - bh} x2={x + sl * d2} y2={y + bh} />
    </g>
  );
  return (
    <g stroke={t.connection} strokeWidth={1.4} fill="none" strokeLinecap="round">
      <line x1={2} y1={y} x2={x + d2 + r + 2} y2={y} />
      <line x1={x + sl * d1} y1={y} x2={x} y2={y - h} />
      <line x1={x + sl * d1} y1={y} x2={x} y2={y + h} />
      <circle cx={x + sl * d2} cy={y} r={r} fill={t.canvas} />
    </g>
  );
}

function NotationLegend() {
  const t = useErdTheme();
  return (
    <div style={{
      position: 'absolute', bottom: 12, left: 12,
      background: t.rowBg, borderRadius: 6,
      border: `1px solid ${t.rowDivider}`, padding: '8px 10px',
      opacity: 0.98, pointerEvents: 'none',
    }}>
      <div style={{ fontSize: 10, fontWeight: 600, color: t.fieldType, marginBottom: 5, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
        Нотация связей
      </div>
      {LEGEND_ITEMS.map(({ end, label }) => (
        <div key={end} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 3 }}>
          <svg width={N.d2 * 2 + 8} height={20} style={{ flexShrink: 0 }}>
            <LegendNotation end={end} />
          </svg>
          <span style={{ fontSize: 11, color: t.fieldName, whiteSpace: 'nowrap' }}>{label}</span>
        </div>
      ))}
    </div>
  );
}
