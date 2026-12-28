// Leitura do que o Graph Connect deixa nas notas. Somente leitura; nunca toca nos arquivos dele.
import type { ConnectStatus, Relation } from './contract.ts';

export const CONNECT_ID = 'graph-connect';
export const CONNECT_VIEW = 'graph-connect-map';
const SUPPORTED = /^1\.4\./;

export function connectStatus(manifest: string | null, communityPlugins: string | null): ConnectStatus {
  let versao = '';
  try {
    const m = JSON.parse(manifest ?? '') as { id?: string; version?: string };
    if (m.id === CONNECT_ID) versao = String(m.version ?? '');
  } catch {
    /* ausente ou ilegível */
  }
  if (!versao) return { instalado: false, ativo: false, versao: '', suporte: 'ausente' };
  let ativo = false;
  try {
    ativo = (JSON.parse(communityPlugins ?? '[]') as string[]).includes(CONNECT_ID);
  } catch {
    /* lista ilegível: trata como inativo */
  }
  return { instalado: true, ativo, versao, suporte: SUPPORTED.test(versao) ? 'suportado' : 'nao-testado' };
}

/** "[[pasta/nota|apelido]]" ou "pasta/nota" → "pasta/nota.md". */
export function notePath(link: string): string {
  const inner = link.replace(/^\s*!?\[\[|\]\]\s*$/g, '').split('|')[0]!.split('#')[0]!.trim();
  return inner && !inner.endsWith('.md') ? `${inner}.md` : inner;
}

/** Links do corpo, marcando os que o Connect escreveu. Versão não suportada: tudo como link comum. */
export function relations(content: string, trustMarkers = true): Relation[] {
  const out = new Map<string, Relation>();
  let section = false;
  let marked = false;
  for (const line of content.split(/\r?\n/)) {
    if (line.includes('<!-- graph-connect-section -->')) section = true;
    else if (line.includes('<!-- /graph-connect-section -->')) section = false;
    const marker = /<!-- graph-connect:[^>]*-->/.test(line);
    const typed = /^\s*(?:[-*]\s*)?([^:[\]<>]{1,40})::\s*\[\[/.exec(line);
    for (const m of line.matchAll(/\[\[([^\]]+)\]\]|\[[^\]]*\]\(([^)\s]+\.md)\)/g)) {
      const raw = m[1] ?? safeDecode(m[2]!);
      const alvo = raw.split('|')[0]!.split('#')[0]!.trim();
      if (!alvo) continue;
      const origem = trustMarkers && (section || marked || marker || typed) ? 'connect' : 'obsidian';
      const rel: Relation = { alvo, origem, ...(typed ? { tipo: typed[1]!.trim() } : {}) };
      const key = `${alvo}|${rel.tipo ?? ''}`;
      if (!out.has(key) || origem === 'connect') out.set(key, rel);
    }
    if (line.trim()) marked = marker;
  }
  return [...out.values()];
}

function safeDecode(v: string): string {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}
