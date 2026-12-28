// Escopo acompanhado e configuração compartilhada (data.json do plugin).
import { PERMISSIONS, type AgentRecord, type Permission } from './access.ts';

export type AgentAccess = 'off' | 'read' | 'write';

export interface Config {
  base: string; // pasta onde itens novos são criados
  folders: string[]; // pastas extras acompanhadas
  notes: string[]; // notas avulsas acompanhadas
  agentAccess: AgentAccess;
  userName: string;
  /** Projeto escolhido pelo usuário na interface; '' = nenhum. Não concede acesso. */
  projetoAtual: string;
  agentesSoPropoem: boolean; // agentes propõem mudanças de planejamento em vez de aplicar
  ui: Record<string, unknown>; // preferências da interface
  agentes: AgentRecord[];
  exigirCredencial: boolean; // ligado ao criar o primeiro agente; só o usuário desliga
}

export const DEFAULT_CONFIG: Config = {
  projetoAtual: '', base: 'Nexus', folders: [], notes: [], agentAccess: 'read', userName: 'usuario', agentesSoPropoem: false, ui: {}, agentes: [], exigirCredencial: false };

export function cleanPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/^\/+|\/+$/g, '').trim();
}

/** Caminho relativo ao cofre, só .md, sem segmentos ocultos ou de escape. */
export function safeNotePath(p: string): boolean {
  if (!p.endsWith('.md') || /^[a-zA-Z]:|^[\\/]/.test(p)) return false;
  return cleanPath(p).split('/').every((s) => s !== '' && !s.startsWith('.'));
}

/** Entrada malformada ou repetida é descartada, sem afrouxar o resto. */
function agents(v: unknown, userName: string): AgentRecord[] {
  const out: AgentRecord[] = [];
  const used = new Set([userName.toLowerCase(), 'usuario']);
  for (const x of Array.isArray(v) ? v : []) {
    const a = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
    const chave = typeof a.chave === 'string' ? a.chave.trim() : '';
    const nome = typeof a.nome === 'string' && a.nome.trim() ? a.nome.trim() : chave;
    if (!chave || typeof a.token_sha256 !== 'string') continue;
    const names = [...new Set([chave.toLowerCase(), nome.toLowerCase()])];
    if (names.some((n) => used.has(n))) continue;
    names.forEach((n) => used.add(n));
    out.push({
      chave,
      nome,
      token_sha256: a.token_sha256,
      permissoes: (Array.isArray(a.permissoes) ? a.permissoes : []).filter((p): p is Permission => PERMISSIONS.includes(p as Permission)),
      projetos: a.projetos === '*' ? '*' : (Array.isArray(a.projetos) ? a.projetos : []).filter((p): p is string => typeof p === 'string'),
      ativo: a.ativo !== false,
    });
  }
  return out;
}

export function normalizeConfig(raw: unknown): Config {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const paths = (v: unknown) =>
    Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string').map(cleanPath).filter(Boolean))] : [];
  const base = typeof o.base === 'string' ? cleanPath(o.base) : '';
  const userName = typeof o.userName === 'string' && o.userName.trim() ? o.userName.trim() : DEFAULT_CONFIG.userName;
  return {
    base: base && base.split('/').every((s) => !s.startsWith('.')) ? base : DEFAULT_CONFIG.base,
    folders: paths(o.folders),
    notes: paths(o.notes),
    agentAccess: o.agentAccess === 'off' || o.agentAccess === 'write' ? o.agentAccess : 'read',
    agentesSoPropoem: o.agentesSoPropoem === true,
    ui: o.ui && typeof o.ui === 'object' && !Array.isArray(o.ui) ? (o.ui as Record<string, unknown>) : {},
    userName,
    projetoAtual: typeof o.projetoAtual === 'string' ? o.projetoAtual : '',
    agentes: agents(o.agentes, userName),
    exigirCredencial: o.exigirCredencial === true,
  };
}

export function inScope(path: string, cfg: Config): boolean {
  if (!safeNotePath(path)) return false;
  if (cfg.notes.includes(path)) return true;
  return [cfg.base, ...cfg.folders].some((f) => path.startsWith(`${f}/`));
}
