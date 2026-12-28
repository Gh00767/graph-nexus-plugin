import type { Presence } from '../../core/agents.ts';
import type { Index } from '../../core/service.ts';
import type { ConnectStatus } from '../../interop/contract.ts';
import type NexusPlugin from '../main.ts';

export type SectionId = 'visao' | 'projetos' | 'atividades' | 'agentes' | 'contexto' | 'historico';

/** Preferências e filtros persistidos em data.json (config.ui). */
export interface UiState {
  section: SectionId;
  project: string; // projeto aberto ('' = lista)
  projectTab: 'resumo' | 'atividades' | 'conhecimento' | 'continuidade';
  view: 'lista' | 'kanban' | 'projeto' | 'prioridade';
  fProjeto: string;
  fEstado: string;
  fPrioridade: string;
  fResponsavel: string;
  arquivados: boolean;
  projetoBusca: string;
  ctxProject: string;
  ctxActivity: string;
  ctxLevel: 'minimo' | 'normal' | 'completo';
  ctxFormat: 'markdown' | 'json';
  ctxOff: string[]; // seções desmarcadas
  hProjeto: string;
  hOrigem: string;
  collapsed: string[]; // blocos recolhidos da visão geral
  blocks: string[]; // ordem dos blocos
  density: 'confortavel' | 'compacta';
  animations: boolean;
  accent: 'tema' | 'nexus';
  rail: boolean; // navegação recolhida
  inspector: boolean; // painel abre ao selecionar
  projetosCompactos: boolean;
  secoesFechadas: string[]; // seções recolhidas do inspetor
}

export const DEFAULT_UI: UiState = {
  section: 'visao',
  project: '',
  projectTab: 'resumo',
  view: 'lista',
  fProjeto: '',
  fEstado: 'abertas',
  fPrioridade: '',
  fResponsavel: '',
  arquivados: false,
  projetoBusca: '',
  ctxProject: '',
  ctxActivity: '',
  ctxLevel: 'normal',
  ctxFormat: 'markdown',
  ctxOff: [],
  hProjeto: '',
  hOrigem: '',
  collapsed: [],
  blocks: ['precisa', 'projetos', 'proximas', 'recentes'],
  density: 'confortavel',
  animations: true,
  accent: 'nexus',
  rail: false,
  inspector: true,
  projetosCompactos: false,
  secoesFechadas: [],
};

export function uiState(raw: Record<string, unknown>): UiState {
  const out = { ...DEFAULT_UI } as Record<string, unknown>;
  for (const [k, def] of Object.entries(DEFAULT_UI)) {
    const v = raw[k];
    if (v !== undefined && typeof v === typeof def && Array.isArray(v) === Array.isArray(def)) out[k] = v;
  }
  return out as unknown as UiState;
}

export interface Ui {
  plugin: NexusPlugin;
  index: Index;
  presences: Presence[];
  inspected: string;
  connect: ConnectStatus;
  state: UiState;
  search: string;
  set(patch: Partial<UiState>): void;
  inspect(id: string): void;
  openNote(path: string): void;
  /** true só na primeira vez que a chave aparece na seção (anima a entrada). */
  fresh(key: string): boolean;
  dragging(on: boolean): void;
  run(op: () => Promise<unknown>, ok?: string): Promise<void>;
}

export function matches(search: string, ...texts: string[]): boolean {
  if (!search) return true;
  const all = texts.join(' ').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return search.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/\s+/).every((w) => all.includes(w));
}
