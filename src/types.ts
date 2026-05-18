export type RelationEnd =
  | 'zero-or-one'   // |o  (optional one — zero or one)
  | 'exactly-one'   // ||  (mandatory one — exactly one)
  | 'zero-or-many'  // o<  (optional many — zero or more)
  | 'one-or-many';  // |<  (mandatory many — one or more)

export interface PrismaField {
  name: string;
  type: string;
  isOptional: boolean;
  isList: boolean;
  isPrimary: boolean;
  isUnique: boolean;
  isRelation: boolean;
  relationTo: string | null;
  relationFields: string[];
  relationReferences: string[];
}

export interface PrismaModel {
  name: string;
  fields: PrismaField[];
}

export interface ERDRelation {
  fromModel: string;
  fromField: string;
  toModel: string;
  toField: string;
  /** notation drawn at the fromModel table end */
  fromEnd: RelationEnd;
  /** notation drawn at the toModel table end */
  toEnd: RelationEnd;
}

export interface TableLayout {
  model: PrismaModel;
  x: number;
  y: number;
}

/** Grid layout preset for the ERD canvas */
export type LayoutPreset =
  | 'auto'   // √n cols, up to 4
  | 'col1'   // single column
  | 'col2'   // 2 columns
  | 'col3'   // 3 columns
  | 'col4'   // 4 columns
  | 'row'    // single row (all horizontal)
  | '16:9'   // wide landscape aspect ratio
  | '4:3'    // classic aspect ratio
  | '9:16'   // portrait aspect ratio
  | 'custom'; // columns / max rows + gaps from layoutOptions

/** Options for SVG/PNG export (canvas uses its own background). */
export interface ExportSettings {
  /** No background fill — transparent PNG/SVG */
  transparentBackground: boolean;
  /** Fill under the diagram when transparentBackground is false (hex, e.g. #eef2f7) */
  backgroundColor: string;
  /** Extra margin around the diagram bounding box (px) */
  padding: number;
  /** PNG pixel ratio vs logical export size (1–4) */
  pngScale: number;
}

/** Custom grid & spacing (used when preset === 'custom') */
export interface LayoutGridOptions {
  /** Desired column count (1…n), may grow if maxRows is tight */
  columns: number;
  /** Target maximum row count; layout widens columns if needed to fit */
  maxRows: number;
  /** Horizontal gap between tables (px); 0 = use auto minimum from font/table width */
  gapX: number;
  /** Vertical gap between table rows (px); 0 = use auto minimum from font size */
  gapY: number;
}
