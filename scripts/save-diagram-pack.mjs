#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';

const packPath = process.argv[2] ?? 'generated-diagrams/diagram-pack.json';
const root = process.cwd();

function esc(value = '') {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function slug(value = 'diagram') {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9а-яё]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'diagram';
}

function wrap(text = '', max = 24) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (next.length > max && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

function textLines(lines, x, y, opts = {}) {
  const { size = 14, weight = 400, anchor = 'middle', fill = '#111', gap = 18 } = opts;
  return lines.map((line, index) =>
    `<text x="${x}" y="${y + index * gap}" text-anchor="${anchor}" font-size="${size}" font-weight="${weight}" fill="${fill}">${esc(line)}</text>`
  ).join('');
}

function svgShell(title, width, height, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<rect width="${width}" height="${height}" fill="#f6f8fb"/>
<text x="32" y="42" font-family="Inter, Arial, sans-serif" font-size="24" font-weight="800" fill="#17233d">${esc(title)}</text>
<g font-family="Inter, Arial, sans-serif">${body}</g>
</svg>`;
}

function renderCards(title, items, rels = []) {
  const cardW = 230;
  const cardH = 110;
  const gapX = 70;
  const gapY = 70;
  const cols = Math.max(1, Math.ceil(Math.sqrt(items.length || 1)));
  const placed = items.map((item, index) => ({
    ...item,
    x: 60 + (index % cols) * (cardW + gapX),
    y: 80 + Math.floor(index / cols) * (cardH + gapY),
    w: cardW,
    h: cardH,
  }));
  const byId = new Map(placed.map((item) => [item.id, item]));
  const width = Math.max(900, 120 + cols * cardW + (cols - 1) * gapX);
  const height = Math.max(620, 130 + Math.ceil((items.length || 1) / cols) * (cardH + gapY));
  const arrows = rels.map((rel) => {
    const from = byId.get(rel.from);
    const to = byId.get(rel.to);
    if (!from || !to) return '';
    const x1 = from.x + from.w;
    const y1 = from.y + from.h / 2;
    const x2 = to.x;
    const y2 = to.y + to.h / 2;
    const midX = (x1 + x2) / 2;
    return `<path d="M ${x1} ${y1} H ${midX} V ${y2} H ${x2 - 8}" fill="none" stroke="#5b677a" stroke-width="1.7" marker-end="url(#arrow)"/>
${textLines(wrap(rel.label ?? '', 24), midX, Math.min(y1, y2) - 8, { size: 12, fill: '#4b5565' })}`;
  }).join('');
  const cards = placed.map((item) => {
    const fill = item.color || (item.kind === 'system' ? '#9a9a9a' : item.kind === 'person' ? '#124f86' : '#438fd1');
    return `<rect x="${item.x}" y="${item.y}" width="${item.w}" height="${item.h}" rx="8" fill="${fill}" stroke="#1f3d65"/>
${textLines(wrap(item.name, 20), item.x + item.w / 2, item.y + 34, { size: 17, weight: 800, fill: '#fff' })}
${textLines(wrap(item.technology || item.type || item.kind || '', 26), item.x + item.w / 2, item.y + 64, { size: 11, fill: '#eef6ff' })}
${textLines(wrap(item.description || '', 28).slice(0, 2), item.x + item.w / 2, item.y + 86, { size: 12, fill: '#fff', gap: 14 })}`;
  }).join('');
  return svgShell(title, width, height, `<defs><marker id="arrow" markerWidth="10" markerHeight="10" refX="9" refY="5" orient="auto"><path d="M0 0 L10 5 L0 10z" fill="#5b677a"/></marker></defs>${arrows}${cards}`);
}

function parsePrismaModels(schema = '') {
  const models = [];
  const re = /model\s+(\w+)\s*\{([\s\S]*?)\}/g;
  let match;
  while ((match = re.exec(schema))) {
    const fields = match[2].split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('//'));
    models.push({ id: match[1], name: match[1], fields });
  }
  return models;
}

function renderErd(title, schema) {
  const models = parsePrismaModels(schema);
  const items = models.map((model) => ({ ...model, description: model.fields.slice(0, 5).join(' | '), kind: 'entity', color: '#2b5797' }));
  return renderCards(title, items, []);
}

function renderC4(doc) {
  const items = [
    ...(doc.people ?? []).map((item) => ({ ...item, kind: 'person' })),
    ...(doc.containers ?? []),
    ...(doc.externalSystems ?? []).map((item) => ({ ...item, kind: 'system' })),
  ];
  return renderCards(doc.title ?? 'C4 Architecture', items, doc.relationships ?? []);
}

function renderSequence(doc) {
  const gapX = 170;
  const top = 90;
  const step = 62;
  const participants = doc.participants ?? [];
  const width = Math.max(900, 120 + participants.length * gapX);
  const height = Math.max(620, top + 90 + (doc.messages?.length ?? 0) * step);
  const byId = new Map(participants.map((p, i) => [p.id, { ...p, x: 80 + i * gapX }]));
  const heads = participants.map((p, i) => {
    const x = 80 + i * gapX;
    return `<rect x="${x - 55}" y="${top}" width="110" height="46" fill="#fff" stroke="#111"/>
${textLines(wrap(p.name, 14), x, top + 28, { size: 12, weight: 700 })}
<path d="M ${x} ${top + 46} V ${height - 60}" stroke="#777" stroke-dasharray="8 8"/>`;
  }).join('');
  const messages = (doc.messages ?? []).map((m, i) => {
    const from = byId.get(m.from);
    const to = byId.get(m.to);
    if (!from || !to) return '';
    const y = top + 92 + i * step;
    const dash = m.type === 'return' ? 'stroke-dasharray="8 7"' : '';
    const marker = m.type === 'return' || m.type === 'async' ? 'openArrow' : 'arrow';
    return `<path d="M ${from.x} ${y} H ${to.x}" fill="none" stroke="#111" stroke-width="1.5" ${dash} marker-end="url(#${marker})"/>
${textLines(wrap(m.label, 34), (from.x + to.x) / 2, y - 8, { size: 12 })}`;
  }).join('');
  return svgShell(doc.title ?? 'UML Sequence', width, height, `<defs><marker id="arrow" markerWidth="10" markerHeight="10" refX="9" refY="5" orient="auto"><path d="M0 0 L10 5 L0 10z" fill="#111"/></marker><marker id="openArrow" markerWidth="10" markerHeight="10" refX="9" refY="5" orient="auto"><path d="M0 0 L10 5 L0 10" fill="none" stroke="#111"/></marker></defs>${heads}${messages}`);
}

function renderBpmn(doc) {
  const nodes = doc.nodes ?? [];
  const lanes = doc.pool?.lanes ?? [];
  const laneH = 180;
  const width = Math.max(1000, 220 + Math.max(1, ...nodes.map((n) => n.order ?? 1)) * 190);
  const height = Math.max(520, 120 + lanes.length * laneH);
  const laneY = new Map(lanes.map((lane, i) => [lane.id, 90 + i * laneH]));
  const placed = nodes.map((node, index) => ({ ...node, x: 150 + ((node.order ?? index + 1) - 1) * 190, y: (laneY.get(node.lane) ?? 90) + 66, w: 130, h: 58 }));
  const byId = new Map(placed.map((node) => [node.id, node]));
  const laneSvg = lanes.map((lane, i) => `<rect x="60" y="${90 + i * laneH}" width="${width - 100}" height="${laneH}" fill="#fff" stroke="#111"/><text x="88" y="${90 + i * laneH + laneH / 2}" text-anchor="middle" transform="rotate(-90 88 ${90 + i * laneH + laneH / 2})" font-size="13">${esc(lane.name)}</text>`).join('');
  const flowSvg = (doc.flows ?? []).map((flow) => {
    const from = byId.get(flow.from);
    const to = byId.get(flow.to);
    if (!from || !to) return '';
    return `<path d="M ${from.x + from.w} ${from.y + from.h / 2} H ${to.x - 8}" fill="none" stroke="#111" marker-end="url(#arrow)"/>${flow.label ? textLines([flow.label], (from.x + to.x) / 2, from.y + 20, { size: 12 }) : ''}`;
  }).join('');
  const nodeSvg = placed.map((node) => {
    const isEvent = node.type.endsWith('Event');
    const isGateway = node.type.endsWith('Gateway');
    if (isEvent) return `<circle cx="${node.x + 38}" cy="${node.y + 29}" r="24" fill="#fff" stroke="#111"/><text x="${node.x + 38}" y="${node.y + 68}" text-anchor="middle" font-size="11">${esc(node.name)}</text>`;
    if (isGateway) return `<path d="M ${node.x + 38} ${node.y} L ${node.x + 76} ${node.y + 29} L ${node.x + 38} ${node.y + 58} L ${node.x} ${node.y + 29} Z" fill="#fff" stroke="#111"/><text x="${node.x + 38}" y="${node.y + 78}" text-anchor="middle" font-size="11">${esc(node.name)}</text>`;
    return `<rect x="${node.x}" y="${node.y}" width="${node.w}" height="${node.h}" rx="8" fill="#fff" stroke="#111"/>${textLines(wrap(node.name, 18), node.x + node.w / 2, node.y + 28, { size: 12 })}`;
  }).join('');
  return svgShell(doc.title ?? 'BPMN 2.0', width, height, `<defs><marker id="arrow" markerWidth="10" markerHeight="10" refX="9" refY="5" orient="auto"><path d="M0 0 L10 5 L0 10z" fill="#111"/></marker></defs><text x="${width / 2}" y="78" text-anchor="middle" font-size="16">${esc(doc.pool?.name ?? '')}</text>${laneSvg}${flowSvg}${nodeSvg}`);
}

function renderFlow(doc) {
  const nodes = doc.nodes ?? [];
  const placed = nodes.map((node, i) => ({ ...node, x: 100 + (i % 4) * 210, y: 90 + Math.floor(i / 4) * 140, w: 150, h: 64 }));
  const byId = new Map(placed.map((node) => [node.id, node]));
  const width = Math.max(900, 160 + Math.min(4, Math.max(1, nodes.length)) * 210);
  const height = Math.max(520, 180 + Math.ceil(nodes.length / 4) * 140);
  const edges = (doc.edges ?? []).map((edge) => {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to) return '';
    return `<path d="M ${from.x + from.w} ${from.y + from.h / 2} H ${to.x - 8}" fill="none" stroke="#2f5597" marker-end="url(#arrow)"/>${edge.label ? textLines([edge.label], (from.x + to.x) / 2, from.y + 20, { size: 12 }) : ''}`;
  }).join('');
  const nodeSvg = placed.map((node) => {
    if (node.type === 'decision') return `<path d="M ${node.x + node.w / 2} ${node.y} L ${node.x + node.w} ${node.y + node.h / 2} L ${node.x + node.w / 2} ${node.y + node.h} L ${node.x} ${node.y + node.h / 2} Z" fill="#fff" stroke="#2f5597"/>${textLines(wrap(node.label, 18), node.x + node.w / 2, node.y + node.h / 2, { size: 12 })}`;
    const rx = node.type === 'start' || node.type === 'end' ? 28 : 8;
    return `<rect x="${node.x}" y="${node.y}" width="${node.w}" height="${node.h}" rx="${rx}" fill="#fff" stroke="#2f5597"/>${textLines(wrap(node.label, 18), node.x + node.w / 2, node.y + 32, { size: 12 })}`;
  }).join('');
  return svgShell(doc.title ?? 'Блок-схема', width, height, `<defs><marker id="arrow" markerWidth="10" markerHeight="10" refX="9" refY="5" orient="auto"><path d="M0 0 L10 5 L0 10z" fill="#2f5597"/></marker></defs>${edges}${nodeSvg}`);
}

async function writeText(file, content) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content, 'utf8');
  return file;
}

const input = path.resolve(root, packPath);
const pack = JSON.parse(await fs.readFile(input, 'utf8'));
const outDir = path.resolve(root, pack.outputDir || 'generated-diagrams');
const sourceDir = path.join(outDir, 'sources');
const imageDir = path.join(outDir, 'images');
const written = [];

await fs.mkdir(sourceDir, { recursive: true });
await fs.mkdir(imageDir, { recursive: true });

if (pack.erd?.schema) {
  const name = slug(pack.erd.title || 'erd');
  written.push(await writeText(path.join(sourceDir, `${name}.prisma`), pack.erd.schema));
  written.push(await writeText(path.join(imageDir, `${name}.svg`), renderErd(pack.erd.title || 'ERD', pack.erd.schema)));
}

for (const [key, list, render] of [
  ['c4', pack.c4 ?? [], renderC4],
  ['sequence', pack.sequence ?? [], renderSequence],
  ['bpmn', pack.bpmn ?? [], renderBpmn],
  ['flowcharts', pack.flowcharts ?? [], renderFlow],
]) {
  for (let i = 0; i < list.length; i += 1) {
    const doc = list[i];
    const name = `${String(i + 1).padStart(2, '0')}-${slug(doc.title || key)}`;
    written.push(await writeText(path.join(sourceDir, `${key}-${name}.json`), JSON.stringify(doc, null, 2)));
    written.push(await writeText(path.join(imageDir, `${key}-${name}.svg`), render(doc)));
  }
}

written.push(await writeText(path.join(outDir, 'manifest.json'), JSON.stringify({
  projectName: pack.projectName ?? '',
  summary: pack.summary ?? '',
  generatedAt: new Date().toISOString(),
  files: written.map((file) => path.relative(root, file)),
}, null, 2)));

console.log(`Saved ${written.length} files:`);
for (const file of written) console.log(`- ${path.relative(root, file)}`);
