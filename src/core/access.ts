// Identidade e permissão de agentes. A credencial identifica a conexão; não isola quem já tem acesso aos arquivos.
import { NexusError } from './schema.ts';

export const PERMISSIONS = ['projetos', 'contexto', 'progresso', 'checkpoint', 'criar', 'editar', 'prioridade', 'propor', 'concluir'] as const;
export type Permission = (typeof PERMISSIONS)[number];
export const PERMISSION_LABEL: Record<Permission, string> = {
  projetos: 'Consultar projetos',
  contexto: 'Consultar contexto',
  progresso: 'Registrar progresso',
  checkpoint: 'Registrar checkpoints e decisões',
  criar: 'Criar atividades',
  editar: 'Editar atividades',
  prioridade: 'Alterar prioridades',
  propor: 'Propor alterações',
  concluir: 'Concluir atividades',
};
export const PRESETS: Record<'leitura' | 'executor' | 'completo', Permission[]> = {
  leitura: ['projetos', 'contexto'],
  executor: ['projetos', 'contexto', 'progresso', 'checkpoint', 'propor'],
  completo: [...PERMISSIONS],
};

export interface AgentRecord {
  chave: string; // única e imutável
  nome: string;
  token_sha256: string;
  permissoes: Permission[];
  projetos: '*' | string[];
  ativo: boolean;
}

export type Grant = Pick<AgentRecord, 'chave' | 'nome' | 'permissoes' | 'projetos'>;
export interface Actor {
  kind: 'user' | 'agent';
  name: string;
  agent?: Grant; // presente somente quando a credencial foi conferida
}

/** Nome declarado pelo cliente MCP normalizado. Só vale para clientes sem credencial. */
export function agentKey(name: string): string {
  const n = name.toLowerCase();
  return n.includes('claude') ? 'claude' : n.includes('codex') ? 'codex' : n.trim();
}

/** `value` (responsável, destinatário, autor) se refere a este agente? Com credencial, igualdade exata. */
export function isSelf(value: string, actor: Actor): boolean {
  const v = value.trim().toLowerCase();
  if (actor.agent) return v === actor.agent.chave.toLowerCase() || v === actor.agent.nome.toLowerCase();
  return agentKey(value) === agentKey(actor.name);
}

export function need(actor: Actor, permission: Permission): void {
  if (actor.agent && !actor.agent.permissoes.includes(permission)) {
    throw new NexusError('NEGADO', `Este agente não tem a permissão "${PERMISSION_LABEL[permission]}".`);
  }
}

export function allowsProject(actor: Actor, project: string): boolean {
  return !actor.agent || actor.agent.projetos === '*' || actor.agent.projetos.includes(project);
}

export async function sha256(text: string): Promise<string> {
  const bytes = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function newToken(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  return `gn_${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export async function resolveActor(
  config: { agentes: AgentRecord[]; exigirCredencial: boolean },
  token: string,
  client: string,
): Promise<Actor> {
  if (token) {
    const hash = await sha256(token);
    const found = config.agentes.find((a) => a.ativo && a.token_sha256 === hash);
    if (!found) throw new NexusError('NEGADO', 'Credencial desconhecida ou revogada.');
    const { chave, nome, permissoes, projetos } = found;
    return { kind: 'agent', name: chave, agent: { chave, nome, permissoes, projetos } };
  }
  if (config.exigirCredencial) {
    throw new NexusError('NEGADO', 'Este cofre exige credencial de agente. Peça ao usuário e informe em GRAPH_NEXUS_TOKEN.');
  }
  const taken = config.agentes.some((a) => [a.chave, a.nome].some((n) => n.toLowerCase() === agentKey(client)));
  if (taken) throw new NexusError('NEGADO', `O nome "${client}" pertence a um agente com credencial.`);
  return { kind: 'agent', name: client };
}
