/**
 * Полная палитра ERD (канвас, таблицы, связи).
 * Пресет `monochrome` — только #000000 и #ffffff (без оттенков серого).
 */
export interface ErdTheme {
  canvas: string;
  grid: string;
  tableHeader: string;
  tableHeaderText: string;
  tableBorder: string;
  rowBg: string;
  rowAlt: string;
  rowPk: string;
  rowFk: string;
  iconPkBg: string;
  iconPkText: string;
  iconFkBg: string;
  iconFkText: string;
  iconVirtBg: string;
  iconVirtText: string;
  fieldName: string;
  fieldNameVirt: string;
  fieldType: string;
  rowDivider: string;
  connection: string;
  connEndpoint: string;
  /** Подложка под линией связи; `'none'` — не рисовать */
  connGlow: string;
  /** Тень под карточкой таблицы; `'none'` — не рисовать */
  tableShadow: string;
}

export const THEME_DEFAULT: ErdTheme = {
  canvas: '#eef2f7',
  grid: '#d8e4f0',
  tableHeader: '#2b5797',
  tableHeaderText: '#ffffff',
  tableBorder: '#4a7fb5',
  rowBg: '#ffffff',
  rowAlt: '#f4f8fd',
  rowPk: '#fffae6',
  rowFk: '#eef6ff',
  iconPkBg: '#fce566',
  iconPkText: '#7a5000',
  iconFkBg: '#aad4f5',
  iconFkText: '#0d4a80',
  iconVirtBg: '#e0eaf4',
  iconVirtText: '#6080a0',
  fieldName: '#1a2b3c',
  fieldNameVirt: '#8faac4',
  fieldType: '#5a7a9a',
  rowDivider: '#dce8f4',
  connection: '#2b5797',
  connEndpoint: '#4a90d9',
  connGlow: 'rgba(0,0,0,0.07)',
  tableShadow: 'rgba(0,30,80,0.13)',
};

/** Только чёрный и белый, без серого (#808080 и т.п.) */
export const THEME_MONOCHROME: ErdTheme = {
  canvas: '#ffffff',
  grid: '#000000',
  tableHeader: '#000000',
  tableHeaderText: '#ffffff',
  tableBorder: '#000000',
  rowBg: '#ffffff',
  rowAlt: '#ffffff',
  rowPk: '#ffffff',
  rowFk: '#ffffff',
  iconPkBg: '#000000',
  iconPkText: '#ffffff',
  iconFkBg: '#000000',
  iconFkText: '#ffffff',
  iconVirtBg: '#ffffff',
  iconVirtText: '#000000',
  fieldName: '#000000',
  fieldNameVirt: '#000000',
  fieldType: '#000000',
  rowDivider: '#000000',
  connection: '#000000',
  connEndpoint: '#000000',
  connGlow: 'none',
  tableShadow: 'none',
};

export const THEME_OCEAN: ErdTheme = {
  ...THEME_DEFAULT,
  canvas: '#e8f4fc',
  grid: '#b8d4ea',
  tableHeader: '#0c6487',
  tableBorder: '#1a7aa3',
  rowAlt: '#eef8fc',
  rowFk: '#e3f2fa',
  iconFkBg: '#7ec8e8',
  iconFkText: '#063651',
  iconVirtBg: '#d4ebf5',
  iconVirtText: '#0a5f82',
  connection: '#0c6487',
  connEndpoint: '#1a9bc7',
};

export const THEME_FOREST: ErdTheme = {
  ...THEME_DEFAULT,
  canvas: '#eef6ef',
  grid: '#c5dcc8',
  tableHeader: '#1e6b3a',
  tableBorder: '#2d8a4e',
  rowAlt: '#f0faf1',
  rowPk: '#f5fce8',
  rowFk: '#e8f5ea',
  iconPkBg: '#d4e157',
  iconPkText: '#33691e',
  iconFkBg: '#a5d6a7',
  iconFkText: '#1b5e20',
  iconVirtBg: '#e8f5e9',
  iconVirtText: '#2e7d32',
  connection: '#1e6b3a',
  connEndpoint: '#43a047',
};

export const THEME_DARK: ErdTheme = {
  canvas: '#1a1d24',
  grid: '#2a3140',
  tableHeader: '#3d5a80',
  tableHeaderText: '#e8eef7',
  tableBorder: '#4a6fa5',
  rowBg: '#252a34',
  rowAlt: '#2c323d',
  rowPk: '#3d3520',
  rowFk: '#243044',
  iconPkBg: '#c9a227',
  iconPkText: '#1a1508',
  iconFkBg: '#4a7ab8',
  iconFkText: '#e8eef7',
  iconVirtBg: '#323948',
  iconVirtText: '#9db0cc',
  fieldName: '#e8eef7',
  fieldNameVirt: '#8fa3bd',
  fieldType: '#9db0cc',
  rowDivider: '#3a4252',
  connection: '#7aa2d4',
  connEndpoint: '#a8c7ef',
  connGlow: 'rgba(0,0,0,0.35)',
  tableShadow: 'rgba(0,0,0,0.45)',
};

export type BuiltinThemeId = 'default' | 'ocean' | 'forest' | 'dark' | 'monochrome';

export const BUILTIN_THEME_MAP: Record<BuiltinThemeId, ErdTheme> = {
  default: THEME_DEFAULT,
  ocean: THEME_OCEAN,
  forest: THEME_FOREST,
  dark: THEME_DARK,
  monochrome: THEME_MONOCHROME,
};

export const THEME_PRESET_LABELS: Record<BuiltinThemeId, string> = {
  default: 'Классика',
  ocean: 'Океан',
  forest: 'Лес',
  dark: 'Тёмная',
  monochrome: 'Ч/Б',
};

/** Ключи темы для UI редактирования (порядок) */
export const THEME_EDIT_KEYS: (keyof ErdTheme)[] = [
  'canvas',
  'grid',
  'tableHeader',
  'tableHeaderText',
  'tableBorder',
  'rowBg',
  'rowAlt',
  'rowPk',
  'rowFk',
  'iconPkBg',
  'iconPkText',
  'iconFkBg',
  'iconFkText',
  'iconVirtBg',
  'iconVirtText',
  'fieldName',
  'fieldNameVirt',
  'fieldType',
  'rowDivider',
  'connection',
  'connEndpoint',
  'connGlow',
  'tableShadow',
];

export const THEME_KEY_LABELS: Record<keyof ErdTheme, string> = {
  canvas: 'Фон канваса',
  grid: 'Сетка',
  tableHeader: 'Шапка таблицы',
  tableHeaderText: 'Текст в шапке',
  tableBorder: 'Рамка таблицы',
  rowBg: 'Строка (чёт)',
  rowAlt: 'Строка (нечёт)',
  rowPk: 'Фон строки PK',
  rowFk: 'Фон строки FK',
  iconPkBg: 'Фон значка PK',
  iconPkText: 'Текст PK',
  iconFkBg: 'Фон значка FK',
  iconFkText: 'Текст FK',
  iconVirtBg: 'Фон навигации',
  iconVirtText: 'Текст навигации',
  fieldName: 'Имя поля',
  fieldNameVirt: 'Имя поля (связь)',
  fieldType: 'Тип поля',
  rowDivider: 'Разделитель строк',
  connection: 'Линия связи',
  connEndpoint: 'Точка на связи',
  connGlow: 'Подсветка связи (none = выкл)',
  tableShadow: 'Тень таблицы (none = выкл)',
};

export function mergeTheme(base: ErdTheme, patch: Partial<ErdTheme>): ErdTheme {
  return { ...base, ...patch };
}
