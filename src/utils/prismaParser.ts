import type { PrismaField, PrismaModel, ERDRelation, RelationEnd } from '../types';

function removeComments(schema: string): string {
  return schema
    .replace(/\/\/[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');
}

function parseField(line: string, modelNames: Set<string>): PrismaField | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('@') || trimmed.startsWith('//')) return null;

  const match = trimmed.match(/^(\w+)\s+(\S+)(.*)/);
  if (!match) return null;

  const [, name, rawType, rest] = match;
  if (name.startsWith('@')) return null;

  let type = rawType;
  const isList = type.endsWith('[]');
  if (isList) type = type.slice(0, -2);
  const isOptional = type.endsWith('?');
  if (isOptional) type = type.slice(0, -1);

  const isPrimary = /@id\b/.test(rest);
  const isUnique = /@unique\b/.test(rest);

  let relationFields: string[] = [];
  let relationReferences: string[] = [];

  const relMatch = rest.match(
    /@relation\s*\([^)]*\bfields\s*:\s*\[([^\]]*)\][^)]*\breferences\s*:\s*\[([^\]]*)\]/
  );
  if (relMatch) {
    relationFields = relMatch[1].split(',').map((s) => s.trim()).filter(Boolean);
    relationReferences = relMatch[2].split(',').map((s) => s.trim()).filter(Boolean);
  }

  const isRelation = modelNames.has(type);

  return {
    name,
    type,
    isOptional,
    isList,
    isPrimary,
    isUnique,
    isRelation,
    relationTo: isRelation ? type : null,
    relationFields,
    relationReferences,
  };
}

/**
 * Determine the RelationEnd notation for each side of a FK relation.
 *
 * fromEnd: notation drawn at the FK (from) model table.
 *   – crow's foot for many, bars for one
 * toEnd:   notation drawn at the PK (to) model table.
 *   – always "one" side; modality depends on FK nullable
 */
function getRelationEnds(
  fromModel: PrismaModel,
  fromRelField: PrismaField
): { fromEnd: RelationEnd; toEnd: RelationEnd } {
  const fkColName = fromRelField.relationFields[0];
  const fkCol = fromModel.fields.find((f) => f.name === fkColName);
  const isFkUnique = fkCol?.isUnique ?? false;
  const isFkOptional = fkCol?.isOptional ?? fromRelField.isOptional ?? false;

  if (isFkUnique) {
    // One-to-one: both sides are "one"
    return {
      fromEnd: isFkOptional ? 'zero-or-one' : 'exactly-one',
      toEnd: isFkOptional ? 'zero-or-one' : 'exactly-one',
    };
  }

  // One-to-many: fromModel is the "many" side
  return {
    fromEnd: isFkOptional ? 'zero-or-many' : 'one-or-many',
    toEnd: isFkOptional ? 'zero-or-one' : 'exactly-one',
  };
}

export function parsePrismaSchema(
  schema: string
): { models: PrismaModel[]; relations: ERDRelation[] } {
  const cleaned = removeComments(schema);
  const rawModels: { name: string; body: string }[] = [];

  const modelRegex = /^\s*model\s+(\w+)\s*\{([\s\S]*?)\n\s*\}/gm;
  let m: RegExpExecArray | null;
  while ((m = modelRegex.exec(cleaned)) !== null) {
    rawModels.push({ name: m[1], body: m[2] });
  }

  const modelNames = new Set(rawModels.map((r) => r.name));

  const models: PrismaModel[] = rawModels.map(({ name, body }) => {
    const fields: PrismaField[] = [];
    for (const line of body.split('\n')) {
      const f = parseField(line, modelNames);
      if (f) fields.push(f);
    }
    return { name, fields };
  });

  const relations: ERDRelation[] = [];
  const seenFK = new Set<string>();

  // ── FK-based relations (explicit @relation with fields/references) ──────────
  for (const model of models) {
    for (const field of model.fields) {
      if (field.isRelation && field.relationFields.length > 0) {
        for (let i = 0; i < field.relationFields.length; i++) {
          const key = `${model.name}.${field.relationFields[i]}->${field.type}.${field.relationReferences[i] ?? 'id'}`;
          if (seenFK.has(key)) continue;
          seenFK.add(key);

          const toModel = models.find((m) => m.name === field.type);
          const { fromEnd, toEnd } = getRelationEnds(model, field);

          relations.push({
            fromModel: model.name,
            fromField: field.relationFields[i],
            toModel: field.type,
            toField: field.relationReferences[i] ?? 'id',
            fromEnd,
            toEnd,
          });

          // Mark the relation field itself so we can display it (not the FK column)
          void toModel; // used implicitly via fromEnd/toEnd
        }
      }
    }
  }

  // ── Implicit many-to-many (both sides have [] with no @relation fields) ─────
  const seenM2M = new Set<string>();
  for (const model of models) {
    for (const field of model.fields) {
      if (
        field.isRelation &&
        field.isList &&
        field.relationFields.length === 0
      ) {
        const toModel = models.find((m) => m.name === field.type);
        if (!toModel) continue;

        // Confirm the other side also has a [] back-reference with no @relation
        const backRef = toModel.fields.find(
          (f) =>
            f.isRelation &&
            f.isList &&
            f.relationTo === model.name &&
            f.relationFields.length === 0
        );
        if (!backRef) continue;

        const key = [model.name, toModel.name].sort().join('<->');
        if (seenM2M.has(key)) continue;
        seenM2M.add(key);

        relations.push({
          fromModel: model.name,
          fromField: field.name,
          toModel: toModel.name,
          toField: backRef.name,
          fromEnd: 'zero-or-many',
          toEnd: 'zero-or-many',
        });
      }
    }
  }

  return { models, relations };
}
