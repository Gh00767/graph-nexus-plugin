// Leitura e edição de frontmatter preservando comentários, chaves alheias, BOM, CRLF e corpo.
import { Document, isMap, parseDocument } from 'yaml';

export interface Split {
  bom: string;
  yaml: string | null; // null = sem frontmatter
  body: string;
  eol: '\n' | '\r\n';
}

export function split(content: string): Split {
  const bom = content.startsWith('\uFEFF') ? '\uFEFF' : '';
  const src = content.slice(bom.length);
  const eol = /^---\r\n/.test(src) || (!src.startsWith('---') && src.includes('\r\n')) ? '\r\n' : '\n';
  const m = /^---\r?\n([\s\S]*?)(?:\r?\n)?^---[ \t]*(?:\r?\n|$)/m.exec(src);
  if (!m || m.index !== 0) return { bom, yaml: null, body: src, eol };
  return { bom, yaml: m[1]!, body: src.slice(m[0].length), eol };
}

export type ParseResult =
  | { ok: true; data: Record<string, unknown>; body: string }
  | { ok: false; error: string };

export function parse(content: string): ParseResult {
  const s = split(content);
  if (s.yaml === null) return { ok: true, data: {}, body: s.body };
  const doc = parseDocument(s.yaml);
  if (doc.errors.length) return { ok: false, error: doc.errors[0]!.message.split('\n')[0]! };
  const data = doc.toJS() as unknown;
  if (data === null || data === undefined) return { ok: true, data: {}, body: s.body };
  if (typeof data !== 'object' || Array.isArray(data)) return { ok: false, error: 'frontmatter não é um mapa' };
  return { ok: true, data: data as Record<string, unknown>, body: s.body };
}

/** Altera somente as chaves informadas. `undefined`, '' e lista vazia removem a chave. */
export function update(content: string, patch: Record<string, unknown>): string {
  const s = split(content);
  const doc = s.yaml === null ? new Document({}) : parseDocument(s.yaml);
  if (doc.errors.length) throw new Error('frontmatter inválido; a nota não foi reescrita');
  if (doc.contents !== null && !isMap(doc.contents)) throw new Error('frontmatter não é um mapa; a nota não foi reescrita');
  if (doc.contents === null) doc.contents = new Document({}).contents as typeof doc.contents;
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) doc.delete(key);
    else doc.set(key, doc.createNode(value));
  }
  if (isMap(doc.contents)) doc.contents.flow = false;
  let yaml = doc.toString({ lineWidth: 0 }).replace(/\n$/, '');
  if (s.eol === '\r\n') yaml = yaml.replace(/\r?\n/g, '\r\n');
  const gap = s.yaml === null && s.body && !/^\r?\n/.test(s.body) ? s.eol : '';
  return `${s.bom}---${s.eol}${yaml}${s.eol}---${s.eol}${gap}${s.body}`;
}

export function compose(data: Record<string, unknown>, body: string): string {
  return update(body ? `\n${body.replace(/\s+$/, '')}\n` : '', data);
}
