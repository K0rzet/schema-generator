import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import BpmnDiagramPage from './components/BpmnDiagramPage';
import CodexDiagramPackPage from './components/CodexDiagramPackPage';
import C4ArchitecturePage from './components/C4ArchitecturePage';
import FlowchartPage from './components/FlowchartPage';
import ErdCanvas from './components/ErdCanvas';
import SequenceDiagramPage from './components/SequenceDiagramPage';
import type { ErdCanvasHandle, ConnectionStyle } from './components/ErdCanvas';
import { parsePrismaSchema } from './utils/prismaParser';
import type { PrismaModel, ERDRelation, LayoutPreset, LayoutGridOptions, ExportSettings } from './types';
import {
  BUILTIN_THEME_MAP,
  mergeTheme,
  THEME_EDIT_KEYS,
  THEME_KEY_LABELS,
  THEME_PRESET_LABELS,
  type BuiltinThemeId,
  type ErdTheme,
} from './erdTheme';
import './App.css';

const BUILTIN_THEME_IDS = Object.keys(BUILTIN_THEME_MAP) as BuiltinThemeId[];
type AppPage = 'erd' | 'c4' | 'sequence' | 'bpmn' | 'flow' | 'codex';

function isHex6(s: string): boolean {
  return /^#[0-9A-Fa-f]{6}$/.test(s.trim());
}

function hexForColorInput(v: string): string {
  return isHex6(v) ? v.trim() : '#000000';
}

const SAMPLE_SCHEMA = `// Пример схемы Prisma
model User {
  id        Int       @id @default(autoincrement())
  email     String    @unique
  name      String?
  createdAt DateTime  @default(now())
  posts     Post[]
  profile   Profile?
}

model Post {
  id          Int        @id @default(autoincrement())
  title       String
  content     String?
  published   Boolean    @default(false)
  authorId    Int
  author      User       @relation(fields: [authorId], references: [id])
  categoryId  Int?
  category    Category?  @relation(fields: [categoryId], references: [id])
  tags        Tag[]
  createdAt   DateTime   @default(now())
}

model Profile {
  id     Int     @id @default(autoincrement())
  bio    String?
  avatar String?
  userId Int     @unique
  user   User    @relation(fields: [userId], references: [id])
}

model Category {
  id    Int    @id @default(autoincrement())
  name  String @unique
  posts Post[]
}

model Tag {
  id    Int    @id @default(autoincrement())
  name  String @unique
  posts Post[]
}
`;

const ERD_AI_PROMPT = `Ты эксперт по Prisma и ERD. Сгенерируй schema.prisma для ERD-диаграммы.

Верни только валидный Prisma schema без Markdown.

Правила:
- Каждая сущность должна быть model.
- У каждой model должен быть первичный ключ @id.
- Для 1:N добавляй FK-поле на стороне "многие" и relation field на обеих сторонах.
- Для 1:1 добавляй FK-поле с @unique на стороне-владельце связи.
- Для optional связи используй ? у relation field и FK-поля.
- Для many-to-many можно использовать implicit M:N через массивы с обеих сторон или явную join model, если у связи есть атрибуты.
- Используй понятные имена полей: userId, authorId, orderId.
- Не добавляй координаты, layout или UI-данные.

Описание предметной области: [ВСТАВЬ ОПИСАНИЕ]`;

// ─── Layout preset descriptor ─────────────────────────────────────────────────
interface PresetDef {
  id: LayoutPreset;
  label: string;
  icon: React.ReactNode;
}

function GridIcon({ cols, rows }: { cols: number; rows: number }) {
  const W = 28, H = 22, pw = (W - (cols + 1)) / cols, ph = (H - (rows + 1)) / rows;
  const rects: React.ReactNode[] = [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      rects.push(<rect key={`${r}-${c}`} x={1 + c * (pw + 1)} y={1 + r * (ph + 1)} width={pw} height={ph} rx={1} fill="currentColor" />);
  return <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ display: 'block', opacity: 0.85 }}>{rects}</svg>;
}

const PRESETS: PresetDef[] = [
  {
    id: 'auto', label: 'Авто',
    icon: (
      <svg width="28" height="22" viewBox="0 0 28 22" style={{ display: 'block' }}>
        <rect x="1" y="1" width="12" height="9" rx="1.5" fill="currentColor" opacity="0.85" />
        <rect x="15" y="1" width="12" height="9" rx="1.5" fill="currentColor" opacity="0.85" />
        <rect x="1" y="12" width="12" height="9" rx="1.5" fill="currentColor" opacity="0.85" />
        <rect x="15" y="12" width="12" height="9" rx="1.5" fill="currentColor" opacity="0.85" />
      </svg>
    ),
  },
  { id: 'col1', label: '1 столб.', icon: <GridIcon cols={1} rows={4} /> },
  { id: 'col2', label: '2 столб.', icon: <GridIcon cols={2} rows={3} /> },
  { id: 'col3', label: '3 столб.', icon: <GridIcon cols={3} rows={2} /> },
  { id: 'col4', label: '4 столб.', icon: <GridIcon cols={4} rows={2} /> },
  { id: 'row',  label: 'Строка',  icon: <GridIcon cols={4} rows={1} /> },
  {
    id: '16:9', label: '16 : 9',
    icon: (
      <svg width="28" height="22" viewBox="0 0 28 22" style={{ display: 'block' }}>
        <rect x="1" y="3" width="26" height="16" rx="2" stroke="currentColor" strokeWidth="1.5" fill="none" opacity="0.85" />
        <text x="14" y="13" textAnchor="middle" fontSize="6" fill="currentColor" fontWeight="700" opacity="0.85">16:9</text>
      </svg>
    ),
  },
  {
    id: '4:3', label: '4 : 3',
    icon: (
      <svg width="28" height="22" viewBox="0 0 28 22" style={{ display: 'block' }}>
        <rect x="2" y="1" width="24" height="20" rx="2" stroke="currentColor" strokeWidth="1.5" fill="none" opacity="0.85" />
        <text x="14" y="13" textAnchor="middle" fontSize="6" fill="currentColor" fontWeight="700" opacity="0.85">4:3</text>
      </svg>
    ),
  },
  {
    id: '9:16', label: '9 : 16',
    icon: (
      <svg width="28" height="22" viewBox="0 0 28 22" style={{ display: 'block' }}>
        <rect x="7" y="1" width="14" height="20" rx="2" stroke="currentColor" strokeWidth="1.5" fill="none" opacity="0.85" />
        <text x="14" y="13" textAnchor="middle" fontSize="6" fill="currentColor" fontWeight="700" opacity="0.85">9:16</text>
      </svg>
    ),
  },
  {
    id: 'custom', label: 'Своя',
    icon: (
      <svg width="28" height="22" viewBox="0 0 28 22" style={{ display: 'block' }}>
        <rect x="2" y="2" width="24" height="18" rx="2" stroke="currentColor" strokeWidth="1.4" fill="none" opacity="0.85" />
        <path d="M8 7h12M8 11h12M8 15h8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" opacity="0.85" />
      </svg>
    ),
  },
];

function ErdInstructionModal({ onClose }: { onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const copyPrompt = () => {
    navigator.clipboard.writeText(ERD_AI_PROMPT).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  return (
    <div className="c4-modal-overlay" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="c4-modal" onClick={(event) => event.stopPropagation()}>
        <div className="c4-modal-header">
          <h2 className="c4-modal-title">Инструкция: Prisma ERD</h2>
          <button type="button" className="c4-modal-close" onClick={onClose}>×</button>
        </div>
        <div className="c4-modal-body">
          <section className="c4-instr-section">
            <h3 className="c4-instr-h3">Ожидаемый ввод</h3>
            <ol className="c4-instr-steps">
              <li>ERD строится из <code>schema.prisma</code>, а не из JSON: редактор парсит <code>model</code>, поля, атрибуты и relation fields.</li>
              <li>Каждая <code>model</code> становится таблицей/сущностью на диаграмме.</li>
              <li><code>@id</code> помечается как PK, поля <code>@relation(fields: ..., references: ...)</code> дают FK-связи.</li>
              <li>Массивы <code>Post[]</code> означают сторону “много”, nullable <code>Profile?</code> или <code>Int?</code> означают optional.</li>
              <li>Координаты не нужны: редактор сам строит сетку и Crow’s Foot нотацию.</li>
            </ol>
          </section>

          <section className="c4-instr-section">
            <div className="c4-instr-section-header">
              <h3 className="c4-instr-h3">Промпт для ИИ</h3>
              <button type="button" className="btn btn-primary c4-copy-btn" onClick={copyPrompt}>{copied ? '✓ Скопировано' : 'Копировать'}</button>
            </div>
            <pre className="c4-instr-code">{ERD_AI_PROMPT}</pre>
          </section>

          <section className="c4-instr-section">
            <h3 className="c4-instr-h3">Нотация ERD / Crow’s Foot</h3>
            <ol className="c4-instr-steps">
              <li><strong>Entity</strong>: сущность предметной области. В Prisma это <code>model</code>, на схеме она выглядит как таблица.</li>
              <li><strong>Attribute</strong>: поле модели. Тип справа показывает Prisma-тип: <code>Int</code>, <code>String</code>, <code>DateTime</code>, enum или relation type.</li>
              <li><strong>PK</strong>: первичный ключ, поле с <code>@id</code>. Обычно <code>id Int @id @default(autoincrement())</code>.</li>
              <li><strong>FK</strong>: внешний ключ, поле из <code>@relation(fields: [userId], references: [id])</code>.</li>
              <li><strong>Ровно один</strong>: обязательная связь к одной записи. В Prisma relation field без <code>?</code>.</li>
              <li><strong>Ноль или один</strong>: optional связь. В Prisma relation field и FK часто имеют <code>?</code>, например <code>profile Profile?</code>.</li>
              <li><strong>Один или много</strong>: обязательная коллекция с точки зрения модели связи. На диаграмме отмечается лапкой Crow’s Foot.</li>
              <li><strong>Ноль или много</strong>: массив relation field, например <code>posts Post[]</code>; запись может иметь любое число связанных записей.</li>
              <li><strong>1:N</strong>: FK находится на стороне “многие”. Пример: <code>Post.authorId</code> указывает на <code>User.id</code>, а <code>User.posts</code> — массив.</li>
              <li><strong>1:1</strong>: FK на одной стороне должен быть уникальным через <code>@unique</code>. Пример: <code>Profile.userId Int @unique</code>.</li>
              <li><strong>M:N implicit</strong>: массивы с обеих сторон, например <code>Post.tags Tag[]</code> и <code>Tag.posts Post[]</code>. Prisma создаёт join table скрыто.</li>
              <li><strong>M:N explicit</strong>: отдельная join model нужна, если у связи есть поля вроде <code>createdAt</code>, <code>role</code>, <code>position</code>.</li>
              <li><strong>Optional FK</strong>: если связь необязательная, FK-поле тоже должно быть nullable: <code>categoryId Int?</code>.</li>
              <li><strong>Relation name</strong>: если между двумя моделями несколько связей, используй именованные relation: <code>@relation("AuthorPosts")</code>.</li>
              <li><strong>Хорошая ERD</strong>: показывает сущности, ключи, кардинальности и навигационные поля без сервисной логики и UI-деталей.</li>
            </ol>
          </section>
        </div>
      </div>
    </div>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────
export default function App() {
  const [activePage, setActivePage] = useState<AppPage>('erd');
  const [showErdInstructions, setShowErdInstructions] = useState(false);
  const [schema, setSchema] = useState(SAMPLE_SCHEMA);
  const [models, setModels] = useState<PrismaModel[]>([]);
  const [relations, setRelations] = useState<ERDRelation[]>([]);
  const [fontSize, setFontSize] = useState(13);
  const [connStyle, setConnStyle] = useState<ConnectionStyle>('rounded');
  const [layoutPreset, setLayoutPreset] = useState<LayoutPreset>('auto');
  const [layoutKey, setLayoutKey] = useState(0);
  const [layoutCustomCols, setLayoutCustomCols] = useState(3);
  const [layoutCustomMaxRows, setLayoutCustomMaxRows] = useState(8);
  const [layoutCustomGapX, setLayoutCustomGapX] = useState(0);
  const [layoutCustomGapY, setLayoutCustomGapY] = useState(0);
  const [showRelationFields, setShowRelationFields] = useState(true);
  const [exportTransparent, setExportTransparent] = useState(false);
  const [exportBgColor, setExportBgColor] = useState('#eef2f7');
  const [exportPadding, setExportPadding] = useState(0);
  const [exportPngScale, setExportPngScale] = useState(2);
  const [statusText, setStatusText] = useState('');
  const [diagramBasePreset, setDiagramBasePreset] = useState<BuiltinThemeId>('default');
  const [diagramColorPatch, setDiagramColorPatch] = useState<Partial<ErdTheme>>({});

  const diagramTheme = useMemo(
    () => mergeTheme(BUILTIN_THEME_MAP[diagramBasePreset], diagramColorPatch),
    [diagramBasePreset, diagramColorPatch]
  );

  const applyDiagramPreset = (id: BuiltinThemeId) => {
    setDiagramBasePreset(id);
    setDiagramColorPatch({});
  };

  const setThemeColor = <K extends keyof ErdTheme>(key: K, value: ErdTheme[K]) => {
    setDiagramColorPatch((prev) => ({ ...prev, [key]: value }));
  };

  const layoutGrid = useMemo<LayoutGridOptions>(
    () => ({
      columns: layoutCustomCols,
      maxRows: layoutCustomMaxRows,
      gapX: layoutCustomGapX,
      gapY: layoutCustomGapY,
    }),
    [layoutCustomCols, layoutCustomMaxRows, layoutCustomGapX, layoutCustomGapY]
  );

  const exportSettings = useMemo<ExportSettings>(
    () => ({
      transparentBackground: exportTransparent,
      backgroundColor: exportBgColor,
      padding: exportPadding,
      pngScale: exportPngScale,
    }),
    [exportTransparent, exportBgColor, exportPadding, exportPngScale]
  );

  const canvasRef = useRef<ErdCanvasHandle>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const parseSchema = useCallback((text: string) => {
    try {
      const result = parsePrismaSchema(text);
      setModels(result.models);
      setRelations(result.relations);
      setStatusText(
        result.models.length > 0
          ? `${result.models.length} моделей · ${result.relations.length} связей`
          : 'Моделей не найдено'
      );
    } catch {
      setStatusText('Ошибка парсинга');
    }
  }, []);

  useEffect(() => { parseSchema(SAMPLE_SCHEMA); }, [parseSchema]);

  const handleSchemaChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      const text = e.target.value;
      setSchema(text);
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => parseSchema(text), 350);
    },
    [parseSchema]
  );

  const handlePreset = (preset: LayoutPreset) => {
    setLayoutPreset(preset);
    setLayoutKey((k) => k + 1); // force full re-layout
  };

  const handleReLayout = () => setLayoutKey((k) => k + 1);

  const clampInt = (v: number, min: number, max: number) =>
    Math.max(min, Math.min(max, Math.round(Number.isFinite(v) ? v : min)));

  const applyCustomGrid = () => {
    setLayoutPreset('custom');
    setLayoutKey((k) => k + 1);
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-brand">
          <div className="topbar-mark">
            <svg width="22" height="22" viewBox="0 0 22 22" fill="none">
              <rect x="2" y="3" width="8" height="6" rx="1.5" fill="#2b5797" />
              <rect x="12" y="3" width="8" height="6" rx="1.5" fill="#769f3f" />
              <rect x="7" y="13" width="8" height="6" rx="1.5" fill="#c06f37" />
            </svg>
          </div>
          <span>Diagram Studio</span>
        </div>
        <nav className="topbar-nav" aria-label="Главная навигация">
          <button
            type="button"
            className={`topbar-tab${activePage === 'erd' ? ' topbar-tab--active' : ''}`}
            onClick={() => setActivePage('erd')}
          >
            ERD генератор
          </button>
          <button
            type="button"
            className={`topbar-tab${activePage === 'c4' ? ' topbar-tab--active' : ''}`}
            onClick={() => setActivePage('c4')}
          >
            C4 архитектура
          </button>
          <button
            type="button"
            className={`topbar-tab${activePage === 'sequence' ? ' topbar-tab--active' : ''}`}
            onClick={() => setActivePage('sequence')}
          >
            UML Sequence
          </button>
          <button
            type="button"
            className={`topbar-tab${activePage === 'bpmn' ? ' topbar-tab--active' : ''}`}
            onClick={() => setActivePage('bpmn')}
          >
            BPMN 2.0
          </button>
          <button
            type="button"
            className={`topbar-tab${activePage === 'flow' ? ' topbar-tab--active' : ''}`}
            onClick={() => setActivePage('flow')}
          >
            Блок-схемы
          </button>
          <button
            type="button"
            className={`topbar-tab${activePage === 'codex' ? ' topbar-tab--active' : ''}`}
            onClick={() => setActivePage('codex')}
          >
            Codex пакет
          </button>
        </nav>
      </header>

      {activePage === 'codex' ? (
        <CodexDiagramPackPage />
      ) : activePage === 'flow' ? (
        <FlowchartPage />
      ) : activePage === 'bpmn' ? (
        <BpmnDiagramPage />
      ) : activePage === 'sequence' ? (
        <SequenceDiagramPage />
      ) : activePage === 'c4' ? (
        <C4ArchitecturePage />
      ) : (
      <>
      <div className="workspace">
      {/* ── Sidebar ─────────────────────────────────────────────────── */}
      <aside className="sidebar">
        <div className="sidebar-header">
          <div className="app-logo">
            <svg width="22" height="22" viewBox="0 0 22 22" fill="none">
              <rect x="1" y="1" width="20" height="20" rx="4" fill="#2b5797" />
              <rect x="4" y="5" width="14" height="3" rx="1" fill="#fff" opacity="0.9" />
              <rect x="4" y="10" width="10" height="2" rx="1" fill="#fff" opacity="0.6" />
              <rect x="4" y="14" width="12" height="2" rx="1" fill="#fff" opacity="0.6" />
            </svg>
          </div>
          <h1 className="app-title">Prisma ERD</h1>
          <button type="button" className="btn btn-secondary c4-instr-btn" onClick={() => setShowErdInstructions(true)} title="Инструкция">?</button>
        </div>

        <div className="sidebar-body">
          <label className="field-label">schema.prisma</label>
          <textarea
            className="schema-input"
            value={schema}
            onChange={handleSchemaChange}
            spellCheck={false}
            placeholder="Вставьте содержимое schema.prisma…"
          />
          <div className="schema-status">{statusText}</div>
        </div>

        <div className="sidebar-footer">
          {/* ── Font size ── */}
          <div className="control-group">
            <div className="control-header">
              <span className="control-label">Размер текста</span>
              <span className="control-value">{fontSize} px</span>
            </div>
            <input
              type="range" min={7} max={128} value={fontSize}
              onChange={(e) => setFontSize(Number(e.target.value))}
              className="slider"
            />
          </div>

          {/* ── Relation navigation fields ── */}
          <label className="check-row">
            <input
              type="checkbox"
              checked={showRelationFields}
              onChange={(e) => setShowRelationFields(e.target.checked)}
            />
            <span>Поля связей (навигация)</span>
          </label>

          {/* ── Diagram colors ── */}
          <div className="control-group">
            <div className="control-header" style={{ marginBottom: 6 }}>
              <span className="control-label">Цвета схемы</span>
            </div>
            <div className="theme-preset-row">
              {BUILTIN_THEME_IDS.map((id) => (
                <button
                  key={id}
                  type="button"
                  className={`theme-preset-chip${diagramBasePreset === id ? ' theme-preset-chip--active' : ''}`}
                  onClick={() => applyDiagramPreset(id)}
                >
                  {THEME_PRESET_LABELS[id]}
                </button>
              ))}
            </div>
            <div className="theme-color-scroll">
              {THEME_EDIT_KEYS.map((key) => {
                const val = diagramTheme[key];
                const label = THEME_KEY_LABELS[key];
                const isGlowOrShadow = key === 'connGlow' || key === 'tableShadow';
                return (
                  <label key={key} className="theme-color-row">
                    <span className="theme-color-label" title={label}>{label}</span>
                    {isGlowOrShadow ? (
                      <div className="theme-glow-row">
                        <input
                          type="text"
                          className="mini-input theme-glow-input"
                          value={val}
                          spellCheck={false}
                          onChange={(e) => setThemeColor(key, e.target.value as ErdTheme[typeof key])}
                          placeholder="none или #rrggbb / rgba(...)"
                        />
                        <button
                          type="button"
                          className="btn btn-secondary theme-none-btn"
                          onClick={() => setThemeColor(key, 'none' as ErdTheme[typeof key])}
                        >
                          Выкл
                        </button>
                      </div>
                    ) : (
                      <div className="color-row">
                        <input
                          type="color"
                          className="color-input"
                          value={hexForColorInput(String(val))}
                          onChange={(e) => setThemeColor(key, e.target.value as ErdTheme[typeof key])}
                          title={label}
                        />
                        <input
                          type="text"
                          className="mini-input color-hex"
                          value={String(val)}
                          spellCheck={false}
                          onChange={(e) => setThemeColor(key, e.target.value as ErdTheme[typeof key])}
                        />
                      </div>
                    )}
                  </label>
                );
              })}
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-full"
              style={{ marginTop: 6 }}
              onClick={() => setDiagramColorPatch({})}
              disabled={Object.keys(diagramColorPatch).length === 0}
            >
              Сбросить правки цветов
            </button>
            <p className="custom-grid-hint">Пресет задаёт базу; поля ниже — точечные правки. «Ч/Б» — только #000000 и #ffffff.</p>
          </div>

          {/* ── Connection style ── */}
          <div className="control-group">
            <span className="control-label" style={{ marginBottom: 5, display: 'block' }}>Стиль связей</span>
            <div className="segmented">
              <button className={`seg-btn${connStyle === 'rounded' ? ' seg-btn--active' : ''}`} onClick={() => setConnStyle('rounded')}>
                <svg width="30" height="14" viewBox="0 0 30 14" fill="none" style={{ display: 'block' }}>
                  <path d="M 2 7 C 10 7 20 7 28 7" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round"/>
                  <circle cx="2" cy="7" r="2" fill="currentColor" />
                  <circle cx="28" cy="7" r="2" fill="currentColor" />
                </svg>
                Скруглённые
              </button>
              <button className={`seg-btn${connStyle === 'straight' ? ' seg-btn--active' : ''}`} onClick={() => setConnStyle('straight')}>
                <svg width="30" height="14" viewBox="0 0 30 14" fill="none" style={{ display: 'block' }}>
                  <path d="M 2 7 H 14 V 3 H 28" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="square"/>
                  <circle cx="2" cy="7" r="2" fill="currentColor" />
                  <circle cx="28" cy="3" r="2" fill="currentColor" />
                </svg>
                Прямые
              </button>
            </div>
          </div>

          {/* ── Layout presets ── */}
          <div className="control-group">
            <div className="control-header" style={{ marginBottom: 6 }}>
              <span className="control-label">Расположение</span>
            </div>
            <div className="preset-grid">
              {PRESETS.map((p) => (
                <button
                  key={p.id}
                  className={`preset-btn${layoutPreset === p.id ? ' preset-btn--active' : ''}`}
                  onClick={() => handlePreset(p.id)}
                  title={p.label}
                >
                  {p.icon}
                  <span className="preset-label">{p.label}</span>
                </button>
              ))}
            </div>
            <button className="btn btn-secondary btn-full" style={{ marginTop: 6 }} onClick={handleReLayout}>
              <svg width="13" height="13" viewBox="0 0 13 13" fill="none" style={{ marginRight: 6 }}>
                <path d="M11 6.5A4.5 4.5 0 1 1 6.5 2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" fill="none"/>
                <path d="M6.5 2 L9 2 L9 4.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
              </svg>
              Перестроить
            </button>

            <div className="custom-grid-panel">
              <div className="control-header" style={{ marginBottom: 6 }}>
                <span className="control-label">Своя сетка</span>
              </div>
              <div className="custom-grid-row">
                <label className="mini-field">
                  <span className="mini-label">Столбцов</span>
                  <input
                    type="number"
                    min={1}
                    max={48}
                    value={layoutCustomCols}
                    onChange={(e) => setLayoutCustomCols(clampInt(Number(e.target.value), 1, 48))}
                    className="mini-input"
                  />
                </label>
                <label className="mini-field">
                  <span className="mini-label">Макс. строк</span>
                  <input
                    type="number"
                    min={1}
                    max={48}
                    value={layoutCustomMaxRows}
                    onChange={(e) => setLayoutCustomMaxRows(clampInt(Number(e.target.value), 1, 48))}
                    className="mini-input"
                  />
                </label>
              </div>
              <div className="custom-grid-row">
                <label className="mini-field">
                  <span className="mini-label">Отступ X</span>
                  <input
                    type="number"
                    min={0}
                    max={4000}
                    value={layoutCustomGapX}
                    onChange={(e) => setLayoutCustomGapX(clampInt(Number(e.target.value), 0, 4000))}
                    className="mini-input"
                    title="0 — авто по размеру шрифта"
                  />
                </label>
                <label className="mini-field">
                  <span className="mini-label">Отступ Y</span>
                  <input
                    type="number"
                    min={0}
                    max={4000}
                    value={layoutCustomGapY}
                    onChange={(e) => setLayoutCustomGapY(clampInt(Number(e.target.value), 0, 4000))}
                    className="mini-input"
                    title="0 — авто по размеру шрифта"
                  />
                </label>
              </div>
              <p className="custom-grid-hint">0 в отступах — авто. «Макс. строк» ограничивает высоту сетки: при необходимости число столбцов увеличится.</p>
              <button type="button" className="btn btn-secondary btn-full" style={{ marginTop: 4 }} onClick={applyCustomGrid}>
                Применить сетку
              </button>
            </div>
          </div>

          {/* ── Export settings ── */}
          <div className="export-panel">
            <div className="control-header" style={{ marginBottom: 6 }}>
              <span className="control-label">Экспорт</span>
            </div>
            <label className="check-row" style={{ marginBottom: 6 }}>
              <input
                type="checkbox"
                checked={exportTransparent}
                onChange={(e) => setExportTransparent(e.target.checked)}
              />
              <span>Прозрачный фон</span>
            </label>
            <label className="mini-field" style={{ marginBottom: 8 }}>
              <span className="mini-label">Цвет фона</span>
              <div className="color-row">
                <input
                  type="color"
                  value={exportBgColor}
                  onChange={(e) => setExportBgColor(e.target.value)}
                  disabled={exportTransparent}
                  className="color-input"
                  title="Для SVG и PNG (если фон не прозрачный)"
                />
                <input
                  type="text"
                  value={exportBgColor}
                  onChange={(e) => setExportBgColor(e.target.value)}
                  disabled={exportTransparent}
                  className="mini-input color-hex"
                  spellCheck={false}
                />
              </div>
            </label>
            <label className="mini-field" style={{ marginBottom: 8 }}>
              <span className="mini-label">Поле вокруг (px)</span>
              <input
                type="number"
                min={0}
                max={800}
                value={exportPadding}
                onChange={(e) => setExportPadding(clampInt(Number(e.target.value), 0, 800))}
                className="mini-input"
              />
            </label>
            <label className="mini-field" style={{ marginBottom: 4 }}>
              <span className="mini-label">Масштаб PNG</span>
              <select
                className="mini-select"
                value={exportPngScale}
                onChange={(e) => setExportPngScale(Number(e.target.value))}
              >
                <option value={1}>1×</option>
                <option value={2}>2×</option>
                <option value={3}>3×</option>
                <option value={4}>4×</option>
              </select>
            </label>
            <p className="custom-grid-hint">SVG: фон и поля; PNG: то же + выбранный масштаб пикселей.</p>
          </div>

          {/* ── View + Export ── */}
          <div className="btn-row">
            <button className="btn btn-secondary" onClick={() => canvasRef.current?.fitToScreen()}>
              <svg width="13" height="13" viewBox="0 0 13 13" fill="none" style={{ marginRight: 5 }}>
                <rect x="1" y="1" width="4" height="4" rx="1" stroke="currentColor" strokeWidth="1.3" fill="none" />
                <rect x="8" y="1" width="4" height="4" rx="1" stroke="currentColor" strokeWidth="1.3" fill="none" />
                <rect x="1" y="8" width="4" height="4" rx="1" stroke="currentColor" strokeWidth="1.3" fill="none" />
                <rect x="8" y="8" width="4" height="4" rx="1" stroke="currentColor" strokeWidth="1.3" fill="none" />
              </svg>
              Вписать
            </button>
            <button className="btn btn-primary" onClick={() => canvasRef.current?.exportSvg()} title="Экспорт SVG">
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none" style={{ marginRight: 4 }}>
                <rect x="1" y="1" width="10" height="8" rx="1.5" stroke="currentColor" strokeWidth="1.3" fill="none" />
                <path d="M6 3.5v4M4 6l2 2.5L8 6" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              SVG
            </button>
            <button className="btn btn-primary" onClick={() => canvasRef.current?.exportPng()} title="Экспорт PNG">
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none" style={{ marginRight: 4 }}>
                <rect x="1" y="1" width="10" height="8" rx="1.5" stroke="currentColor" strokeWidth="1.3" fill="none" />
                <path d="M6 3.5v4M4 6l2 2.5L8 6" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              PNG
            </button>
          </div>
        </div>
      </aside>

      {/* ── Canvas ──────────────────────────────────────────────────── */}
      <main className="canvas-wrap">
        <ErdCanvas
          ref={canvasRef}
          models={models}
          relations={relations}
          fontSize={fontSize}
          connectionStyle={connStyle}
          layoutPreset={layoutPreset}
          layoutKey={layoutKey}
          showRelationFields={showRelationFields}
          layoutGrid={layoutGrid}
          exportSettings={exportSettings}
          theme={diagramTheme}
        />
        {models.length === 0 && (
          <div className="canvas-empty-overlay" role="status" aria-live="polite">
            <div className="empty-state">
              <svg width="48" height="48" viewBox="0 0 48 48" fill="none" opacity="0.3">
                <rect x="4" y="8" width="40" height="32" rx="4" stroke="#2b5797" strokeWidth="2.5" fill="none" />
                <rect x="10" y="14" width="28" height="5" rx="2" fill="#2b5797" />
                <rect x="10" y="23" width="20" height="3" rx="1.5" fill="#2b5797" />
                <rect x="10" y="30" width="24" height="3" rx="1.5" fill="#2b5797" />
              </svg>
              <p>Введите схему Prisma слева<br />для отображения ERD</p>
            </div>
          </div>
        )}
      </main>
      </div>
      {showErdInstructions && <ErdInstructionModal onClose={() => setShowErdInstructions(false)} />}
      </>
      )}
    </div>
  );
}
