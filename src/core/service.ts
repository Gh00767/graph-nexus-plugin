// Todas as regras de escrita. A interface e o MCP só passam por aqui.
import { compose, parse, update } from './frontmatter.ts';
import type { Port } from './port.ts';
import { revision } from './revision.ts';
import { blockReasons, createsCycle, dependencies, type ById } from './rules.ts';
import { cleanPath, type Config } from './scope.ts';
import {
  ID_PREFIX,
  INSTRUCTION_STATUS,
  INSTRUCTION_TYPES,
  NexusError,
  PRIORITIES,
  STATES,
  list,
  text,
  toItem,
  type Activity,
  type Checkpoint,
  type Decision,
  type Instruction,
  type InstructionStatus,
  type InstructionType,
  type Item,
  type Proposal,
  type Kind,
  type Priority,
  type Project,
  type State,
} from './schema.ts';

import { agentKey, allowsProject, isSelf, need, type Actor } from './access.ts';
export { agentKey, type Actor } from './access.ts';

export interface Index {
  projects: Map<string, Project>;
  activities: ById;
  checkpoints: Checkpoint[]; // mais recente primeiro
  decisions: Decision[]; // mais recente primeiro
  warnings: string[];
  duplicates: Set<string>;
  instructions: Instruction[]; // mais recente primeiro
  proposals: Proposal[]; // mais recente primeiro
  events: HistoryEvent[]; // mais recente primeiro
}

export interface HistoryEvent {
  em: string;
  projeto: string;
  tipo: string;
  alvo: string;
  detalhe: string;
  por: string;
  origem: string;
}

const HISTORY_LINE = /^- (\S+) \| ([^|]*) \| ([^|]*) \| ([^|]*) \| ([^|]*) \| ([^|]*)$/;
const cell = (v: string) => v.replace(/\s+/g, ' ').replace(/\|/g, '/').trim().slice(0, 300);
const USER: Actor = { kind: 'user', name: 'usuario' };


interface Cached {
  stamp: string;
  item: Item | null;
  events: HistoryEvent[];
  warnings: string[];
}

export type ProjectInput = Partial<
  Pick<
    Project,
    | 'nome'
    | 'descricao'
    | 'objetivo'
    | 'estado'
    | 'prioridade'
    | 'caminho'
    | 'proxima_acao'
    | 'motivo_bloqueio'
    | 'restricoes'
    | 'arquivos'
    | 'referencias'
    | 'responsavel'
    | 'arquivado'
    | 'icone'
    | 'notas_relacionadas'
  >
>;

export type ActivityInput = Partial<
  Pick<
    Activity,
    | 'projeto'
    | 'titulo'
    | 'estado'
    | 'prioridade'
    | 'depende_de'
    | 'resultado_esperado'
    | 'para_dia'
    | 'proxima_acao'
    | 'motivo_bloqueio'
    | 'arquivos'
    | 'operacao_por'
    | 'operacao_sinal_em'
    | 'operacao_evidencia'
    | 'operacao_sessao'
    | 'responsavel'
    | 'arquivado'
    | 'ordem'
    | 'descricao'
    | 'evidencias'
  >
>;

export interface CheckpointInput {
  projeto: string;
  atividade?: string;
  estado: State;
  solicitado: string;
  executado?: string[];
  evidencias?: string[];
  pendencias?: string[];
  proxima_acao?: string;
  motivo_bloqueio?: string;
  arquivos?: string[];
  testes?: string[];
  limitacoes?: string[];
}

export interface DecisionInput {
  projeto: string;
  atividade?: string;
  titulo: string;
  decisao: string;
  motivo?: string;
}

const PROJECT_KEYS = [
  'nome',
  'descricao',
  'objetivo',
  'estado',
  'prioridade',
  'caminho',
  'proxima_acao',
  'motivo_bloqueio',
  'restricoes',
  'arquivos',
  'referencias',
  'responsavel',
  'arquivado',
  'icone',
  'notas_relacionadas',
] as const;
const ACTIVITY_KEYS = [
  'titulo',
  'estado',
  'prioridade',
  'depende_de',
  'resultado_esperado',
  'para_dia',
  'proxima_acao',
  'motivo_bloqueio',
  'arquivos',
  'operacao_por',
  'operacao_sinal_em',
  'operacao_evidencia',
  'operacao_sessao',
  'responsavel',
  'arquivado',
  'ordem',
  'descricao',
  'evidencias',
] as const;
const LIST_KEYS = new Set(['restricoes', 'arquivos', 'referencias', 'depende_de', 'notas_relacionadas', 'evidencias']);
// Campos de planejamento: com "agentes só propõem", o agente não os altera direto.
const PLANNING = ['nome', 'titulo', 'descricao', 'objetivo', 'prioridade', 'depende_de', 'resultado_esperado'];
const MAX_TEXT = 4000;

function pick(input: object, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const src = input as Record<string, unknown>;
  for (const k of keys) {
    if (src[k] === undefined) continue;
    if (k === 'arquivado') {
      out[k] = src[k] === true || src[k] === 'true' ? true : '';
      continue;
    }
    if (k === 'ordem') {
      out[k] = typeof src[k] === 'number' && Number.isFinite(src[k]) ? src[k] : '';
      continue;
    }
    const v = LIST_KEYS.has(k) ? list(src[k]) : text(src[k]);
    if ((Array.isArray(v) ? v.join('') : v).length > MAX_TEXT) throw new NexusError('INVALIDO', `Campo "${k}" grande demais.`);
    out[k] = v;
  }
  return out;
}

function checkEnums(data: Record<string, unknown>): void {
  if (data.estado !== undefined && !STATES.includes(data.estado as State)) {
    throw new NexusError('INVALIDO', `Estado inválido. Use: ${STATES.join(', ')}.`);
  }
  if (data.prioridade !== undefined && !PRIORITIES.includes(data.prioridade as Priority)) {
    throw new NexusError('INVALIDO', `Prioridade inválida. Use: ${PRIORITIES.join(', ')}.`);
  }
  const day = data.para_dia;
  if (day && !(/^\d{4}-\d{2}-\d{2}$/.test(day as string) && !Number.isNaN(Date.parse(day as string)))) {
    throw new NexusError('INVALIDO', 'Data do dia planejado deve ser AAAA-MM-DD.');
  }
}

function required(value: unknown, label: string): string {
  const v = text(value);
  if (!v) throw new NexusError('INVALIDO', `${label} é obrigatório.`);
  return v;
}

export function fileName(name: string): string {
  const clean = name
    .replace(/[\\/:*?"<>|#^[\]\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|[. ]+$/g, '')
    .slice(0, 60)
    .trim();
  if (!clean) return 'sem nome';
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(clean) ? `${clean} item` : clean;
}

export class NexusService {
  port: Port;
  config: () => Config | Promise<Config>;
  now: () => Date;
  random: () => string;

  constructor(
    port: Port,
    config: () => Config | Promise<Config>,
    now: () => Date = () => new Date(),
    random: () => string = () => Math.random().toString(36).slice(2, 10).padEnd(8, '0'),
  ) {
    this.port = port;
    this.config = config;
    this.now = now;
    this.random = random;
  }

  async load(): Promise<Index> {
    const index: Index = {
      projects: new Map(),
      activities: new Map(),
      checkpoints: [],
      decisions: [],
      warnings: [],
      duplicates: new Set(),
      instructions: [],
      proposals: [],
      events: [],
    };
    const seen = new Set<string>();
    for (const path of (await this.port.list()).sort()) {
      let entry: Cached;
      try {
        entry = await this.readNote(path);
      } catch {
        index.warnings.push(`${path}: não foi possível ler.`);
        continue;
      }
      index.warnings.push(...entry.warnings);
      index.events.push(...entry.events);
      const item = entry.item;
      if (!item) continue;
      if (seen.has(item.id)) {
        index.duplicates.add(item.id);
        index.warnings.push(`${path}: id duplicado "${item.id}"; escrita recusada até corrigir.`);
        continue;
      }
      seen.add(item.id);
      if (item.kind === 'projeto') index.projects.set(item.id, item);
      else if (item.kind === 'atividade') index.activities.set(item.id, item);
      else if (item.kind === 'checkpoint') index.checkpoints.push(item);
      else if (item.kind === 'decisao') index.decisions.push(item);
      else if (item.kind === 'instrucao') index.instructions.push(item);
      else index.proposals.push(item);
    }
    const newest = (a: { criado_em: string; id: string }, b: { criado_em: string; id: string }) =>
      b.criado_em.localeCompare(a.criado_em) || b.id.localeCompare(a.id);
    index.checkpoints.sort(newest);
    index.decisions.sort(newest);
    index.instructions.sort(newest);
    index.proposals.sort(newest);
    index.events.sort((a, b) => b.em.localeCompare(a.em));
    return index;
  }

  private cache = new Map<string, Cached>();

  private async readNote(path: string): Promise<Cached> {
    const stamp = this.port.stamp ? await this.port.stamp(path) : '';
    const hit = stamp ? this.cache.get(path) : undefined;
    if (hit && hit.stamp === stamp) return hit;
    const content = await this.port.read(path);
    const entry: Cached = { stamp, item: null, events: [], warnings: [] };
    const p = parse(content);
    if (!p.ok) {
      if (/^\uFEFF?---[\s\S]*?\bnexus\s*:/.test(content)) entry.warnings.push(`${path}: YAML inválido (${p.error}).`);
    } else if (text(p.data.historico_de)) {
      const projeto = text(p.data.historico_de);
      for (const line of p.body.split(/\r?\n/)) {
        const m = HISTORY_LINE.exec(line);
        if (m) {
          const [, em, tipo, alvo, detalhe, por, origem] = m.map((x) => x.trim()) as string[];
          entry.events.push({ em: em!, projeto, tipo: tipo!, alvo: alvo!, detalhe: detalhe!, por: por!, origem: origem! });
        }
      }
    } else {
      entry.item = toItem(p.data, path, revision(content), p.body, entry.warnings);
    }
    if (stamp) this.cache.set(path, entry);
    return entry;
  }

  /** Anexa ao histórico mensal do projeto. Falha aqui nunca desfaz a operação principal. */
  async record(project: Project, tipo: string, alvo: string, detalhe: string, actor: Actor): Promise<boolean> {
    const stamp = this.stamp();
    const line = `- ${stamp} | ${cell(tipo)} | ${cell(alvo)} | ${cell(detalhe)} | ${cell(actor.name)} | ${actor.kind === 'agent' ? 'mcp' : 'interface'}\n`;
    try {
      const path = cleanPath(`${await this.folderOf(project)}/Historico/${stamp.slice(0, 7)}.md`);
      for (let i = 0; i < 3; i++) {
        try {
          await this.port.process(path, (c) => `${c.replace(/\n*$/, '\n')}${line}`);
          return true;
        } catch {
          try {
            await this.port.create(path, compose({ historico_de: project.id }, line));
            return true;
          } catch {
            /* criado por outro processo: tenta anexar de novo */
          }
        }
      }
    } catch {
      /* histórico é auxiliar */
    }
    return false;
  }

  private async recordChanges(index: Index, before: Project | Activity, data: Record<string, unknown>, actor: Actor) {
    const project = before.kind === 'projeto' ? before : index.projects.get(before.projeto);
    if (!project) return;
    for (const k of ['estado', 'prioridade', 'responsavel', 'arquivado'] as const) {
      if (data[k] === undefined) continue;
      const from = String(before[k] || '');
      const to = String(data[k] || '');
      if (from !== to) await this.record(project, k, before.id, `${from || '-'} → ${to || '-'}`, actor);
    }
    if (before.kind === 'atividade' && data.operacao_evidencia !== undefined && data.operacao_evidencia !== before.operacao_evidencia) {
      await this.record(project, 'operacao', before.id, String(data.operacao_evidencia || 'encerrada'), actor);
    }
  }

  private newId(kind: Kind): string {
    return `${ID_PREFIX[kind]}-${this.random()}`;
  }

  private stamp(): string {
    return this.now().toISOString();
  }

  private project(index: Index, id: string): Project {
    const p = index.projects.get(id);
    if (!p) throw new NexusError('NAO_ENCONTRADO', `Projeto "${id}" não encontrado.`);
    return p;
  }

  private activity(index: Index, id: string): Activity {
    const a = index.activities.get(id);
    if (!a) throw new NexusError('NAO_ENCONTRADO', `Atividade "${id}" não encontrada.`);
    return a;
  }

  /** Pasta de um projeto: a da própria nota, se for "Pasta/Pasta.md"; senão base/<nome>. */
  private async folderOf(p: Project): Promise<string> {
    const parts = p.path.split('/');
    const file = parts.pop()!.replace(/\.md$/, '');
    if (parts.length && parts[parts.length - 1] === file) return parts.join('/');
    return `${(await this.config()).base}/${fileName(p.nome)} (${p.id.slice(4)})`;
  }

  private async createNote(folder: string, name: string, data: Record<string, unknown>, body = ''): Promise<string> {
    const clean = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== '' && !(Array.isArray(v) && !v.length)));
    const path = cleanPath(`${folder}/${name}.md`);
    await this.port.create(path, compose(clean, body));
    return path;
  }

  private async write(item: Item, expected: string, patch: Record<string, unknown>, index: Index): Promise<void> {
    if (index.duplicates.has(item.id)) throw new NexusError('INVALIDO', `Id "${item.id}" duplicado; corrija as notas antes.`);
    if (!expected) throw new NexusError('INVALIDO', 'revisao_esperada é obrigatória.');
    await this.port.process(item.path, (content) => {
      const current = revision(content);
      if (current !== expected) {
        throw new NexusError('CONFLITO', `A nota mudou desde a leitura (revisão atual ${current}). Releia e tente de novo.`);
      }
      return update(content, patch);
    });
  }

  async createProject(input: ProjectInput): Promise<string> {
    const data = pick(input, PROJECT_KEYS);
    const nome = required(data.nome, 'Nome');
    data.estado ??= 'pendente';
    data.prioridade ??= 'media';
    checkEnums(data);
    if (data.estado === 'bloqueado') required(data.motivo_bloqueio, 'Motivo do bloqueio');
    const index = await this.load();
    const id = this.newId('projeto');
    const base = (await this.config()).base;
    let name = fileName(nome);
    const taken = (await this.port.list()).some((p) => p.toLowerCase() === `${base}/${name}/${name}.md`.toLowerCase());
    if (taken || [...index.projects.values()].some((p) => p.nome.toLowerCase() === nome.toLowerCase())) {
      name = `${name} (${id.slice(4)})`;
    }
    const path = await this.createNote(`${base}/${name}`, name, { nexus: 'projeto', id, ...data, atualizado: this.stamp() });
    await this.record({ id, path, nome } as Project, 'criacao', id, nome, USER);
    return id;
  }

  /** Transforma uma nota existente em projeto, preservando o conteúdo dela. */
  async adoptNote(path: string, input: ProjectInput): Promise<string> {
    const data = pick(input, PROJECT_KEYS);
    data.nome ||= path.split('/').pop()!.replace(/\.md$/, '');
    data.estado ??= 'desconhecido';
    data.prioridade ??= 'media';
    checkEnums(data);
    const id = this.newId('projeto');
    await this.port.process(path, (content) => {
      const p = parse(content);
      if (!p.ok) throw new NexusError('INVALIDO', `Frontmatter inválido: ${p.error}`);
      if (text(p.data.nexus)) throw new NexusError('INVALIDO', 'Esta nota já é um item do Nexus.');
      const clash = ['id', ...PROJECT_KEYS].filter((k) => p.data[k] !== undefined);
      const patch: Record<string, unknown> = { ...data };
      for (const k of clash) delete patch[k];
      if (clash.includes('id')) throw new NexusError('INVALIDO', 'A nota já tem uma propriedade "id"; não vou sobrescrevê-la.');
      return update(content, { nexus: 'projeto', id, ...patch, atualizado: this.stamp() });
    });
    return id;
  }

  private checkAgent(changed: Record<string, unknown>, before: object, config: Config): void {
    const diff = (k: string) =>
      changed[k] !== undefined && JSON.stringify(changed[k]) !== JSON.stringify((before as Record<string, unknown>)[k]);
    if (diff('arquivado')) throw new NexusError('NEGADO', 'Somente o usuário arquiva ou restaura itens.');
    if (diff('notas_relacionadas')) {
      throw new NexusError('NEGADO', 'Notas associadas são escolhidas pelo usuário; use propor_alteracao.');
    }
    if (config.agentesSoPropoem && PLANNING.some(diff)) {
      throw new NexusError('NEGADO', 'O usuário pediu que mudanças de planejamento sejam propostas; use propor_alteracao.');
    }
  }

  /** Projeto fora da lista do agente é tratado como inexistente. */
  private inGrant(actor: Actor, project: string, id: string): void {
    if (!allowsProject(actor, project)) throw new NexusError('NAO_ENCONTRADO', `Item "${id}" não encontrado.`);
  }

  /** Regras de integridade para todo agente, mais as permissões de quem tem credencial. */
  private authorizeActivity(current: Activity, data: Record<string, unknown>, actor: Actor): void {
    if (actor.kind !== 'agent') return;
    this.inGrant(actor, current.projeto, current.id);
    const diff = (k: string) =>
      data[k] !== undefined && JSON.stringify(data[k]) !== JSON.stringify((current as unknown as Record<string, unknown>)[k]);
    const mine = !!current.responsavel && isSelf(current.responsavel, actor);
    if (current.responsavel && !mine) throw new NexusError('NEGADO', `A atividade é de ${current.responsavel}.`);
    const claim = data.responsavel as string | undefined;
    if (claim && !isSelf(claim, actor)) throw new NexusError('NEGADO', 'Um agente não atribui atividade a terceiros.');
    const progress = ['estado', 'proxima_acao', 'motivo_bloqueio', 'evidencias', 'responsavel', 'operacao_evidencia'].some(diff);
    if (!mine && !claim && (diff('estado') || diff('evidencias') || !!data.operacao_evidencia)) {
      throw new NexusError('NEGADO', 'Assuma a atividade com iniciar_trabalho antes de registrar progresso.');
    }
    if (progress) need(actor, 'progresso');
    if (diff('prioridade')) need(actor, 'prioridade');
    if (['titulo', 'descricao', 'depende_de', 'resultado_esperado', 'para_dia', 'arquivos'].some(diff)) need(actor, 'editar');
    if (diff('depende_de') && current.depende_de.some((d) => !(data.depende_de as string[]).includes(d))) {
      throw new NexusError('NEGADO', 'Remover dependência é decisão do usuário; use propor_alteracao.');
    }
    if (diff('estado')) this.checkTransition(current, data.estado as State, actor);
  }

  private checkTransition(current: Activity, next: State, actor: Actor): void {
    const from: Partial<Record<State, State[]>> = {
      'em-andamento': ['pendente', 'desconhecido', 'pausado', 'bloqueado'],
      bloqueado: ['pendente', 'em-andamento'],
      pausado: ['em-andamento'],
      'aguardando-confirmacao': ['em-andamento'],
      concluido: ['em-andamento'],
    };
    if (current.estado === 'aguardando-confirmacao' || current.estado === 'concluido') {
      throw new NexusError('NEGADO', 'Somente o usuário confirma, reabre ou devolve uma atividade, pela interface do Obsidian.');
    }
    if (current.estado_por === 'usuario' && (current.estado === 'pausado' || current.estado === 'bloqueado')) {
      throw new NexusError('NEGADO', `Você deixou como "${current.estado}" por decisão do usuário; só ele desfaz.`);
    }
    if (!from[next]?.includes(current.estado)) {
      throw new NexusError('NEGADO', `Agentes não passam uma atividade de "${current.estado}" para "${next}".`);
    }
    if (next === 'concluido') need(actor, 'concluir');
  }

  async updateProject(id: string, input: ProjectInput, expected: string, actor: Actor = USER): Promise<void> {
    const index = await this.load();
    const current = this.project(index, id);
    const data = pick(input, PROJECT_KEYS);
    if (data.nome !== undefined) required(data.nome, 'Nome');
    checkEnums(data);
    if (actor.kind === 'agent') {
      this.inGrant(actor, current.id, id);
      need(actor, 'editar');
      this.checkAgent(data, current, await this.config());
      this.checkAgentProjectState(current, data.estado as State | undefined);
    }
    const estado = (data.estado as State) ?? current.estado;
    if (estado === 'bloqueado') required(data.motivo_bloqueio ?? current.motivo_bloqueio, 'Motivo do bloqueio');
    else if (data.estado !== undefined) data.motivo_bloqueio = '';
    await this.write(current, expected, { ...data, atualizado: this.stamp() }, index);
    await this.recordChanges(index, current, data, actor);
  }

  private checkAgentProjectState(current: Project, next?: State): void {
    if (next === undefined || next === current.estado) return;
    if (next === 'concluido' || current.estado === 'aguardando-confirmacao') {
      throw new NexusError('NEGADO', 'Somente o usuário conclui um projeto ou o tira de "aguardando confirmação".');
    }
  }

  private checkActivity(index: Index, next: Activity, changed: Record<string, unknown>, actor: Actor, before?: Activity) {
    const all: ById = new Map(index.activities).set(next.id, next);
    if (changed.depende_de !== undefined) {
      if (next.depende_de.includes(next.id)) throw new NexusError('INVALIDO', 'Uma atividade não pode depender dela mesma.');
      const missing = next.depende_de.filter((d) => !index.activities.has(d));
      if (missing.length) throw new NexusError('NAO_ENCONTRADO', `Dependência inexistente: ${missing.join(', ')}.`);
      if (createsCycle(next.id, next.depende_de, all)) throw new NexusError('INVALIDO', 'Isso criaria dependência circular.');
    }
    if (next.estado === 'bloqueado') required(next.motivo_bloqueio, 'Motivo do bloqueio');
    const moved = next.estado !== before?.estado;
    if (moved && (next.estado === 'em-andamento' || next.estado === 'concluido')) {
      const open = dependencies(next, all).filter((d) => d.aberta);
      if (open.length) {
        const label = (d: { id: string; titulo: string }) => {
          const project = index.activities.get(d.id)?.projeto;
          return project && !allowsProject(actor, project) ? 'atividade de projeto não autorizado' : `${d.titulo} (${d.id})`;
        };
        throw new NexusError('BLOQUEADO', `Dependências abertas: ${open.map(label).join(', ')}.`);
      }
    }
    if (actor.kind === 'agent' && moved && (next.estado === 'concluido' || next.estado === 'aguardando-confirmacao')) {
      const proof = index.checkpoints.some(
        (c) => c.atividade === next.id && c.evidencias.length && isSelf(c.por, actor) && c.criado_em >= (before?.estado_em ?? ''),
      );
      if (!proof) {
        throw new NexusError('NEGADO', 'Registre antes um checkpoint seu desta atividade, com evidências, posterior à última troca de estado.');
      }
    }
  }

  async createActivity(input: ActivityInput, actor: Actor): Promise<string> {
    const index = await this.load();
    const project = this.project(index, required(input.projeto, 'Projeto'));
    const data = pick(input, ACTIVITY_KEYS);
    required(data.titulo, 'Título');
    data.estado ??= 'pendente';
    data.prioridade ??= 'media';
    checkEnums(data);
    if (actor.kind === 'agent') {
      this.inGrant(actor, project.id, project.id);
      need(actor, 'criar');
      if (data.prioridade !== 'media') need(actor, 'prioridade');
      if (data.estado !== 'pendente') throw new NexusError('NEGADO', 'Atividade criada por agente nasce pendente.');
      if (data.responsavel && !isSelf(data.responsavel as string, actor)) {
        throw new NexusError('NEGADO', 'Um agente não atribui atividade a terceiros.');
      }
    }
    const id = this.newId('atividade');
    const next = {
      id,
      projeto: project.id,
      depende_de: [],
      motivo_bloqueio: '',
      ...data,
    } as unknown as Activity;
    this.checkActivity(index, next, data, actor);
    if (actor.kind === 'agent' && data.arquivado) throw new NexusError('NEGADO', 'Somente o usuário arquiva itens.');
    const name = `${fileName(data.titulo as string)} (${id.slice(4)})`;
    await this.createNote(`${await this.folderOf(project)}/Atividades`, name, {
      nexus: 'atividade',
      id,
      projeto: project.id,
      ...data,
      estado_por: actor.kind === 'user' ? 'usuario' : actor.name,
      estado_em: this.stamp(),
      atualizado: this.stamp(),
    });
    await this.record(project, 'criacao', id, data.titulo as string, actor);
    return id;
  }

  async updateActivity(id: string, input: ActivityInput, expected: string, actor: Actor): Promise<void> {
    const index = await this.load();
    const current = this.activity(index, id);
    const data = pick(input, ACTIVITY_KEYS);
    if (data.titulo !== undefined) required(data.titulo, 'Título');
    checkEnums(data);
    if (data.estado !== undefined && data.estado !== 'bloqueado') data.motivo_bloqueio = '';
    const next = { ...current, ...data } as Activity;
    if (actor.kind === 'agent') {
      this.authorizeActivity(current, data, actor);
      // A nota fica fora de ACTIVITY_KEYS, mas também grava no histórico.
      if (actor.kind === 'agent' && (input as { nota?: unknown }).nota !== undefined) need(actor, 'progresso');
      this.checkAgent(data, current, await this.config());
    }
    this.checkActivity(index, next, data, actor, current);
    const moved = next.estado !== current.estado;
    const stateMark = moved ? { estado_por: actor.kind === 'user' ? 'usuario' : actor.name, estado_em: this.stamp() } : {};
    await this.write(current, expected, { ...data, ...stateMark, atualizado: this.stamp() }, index);
    await this.recordChanges(index, current, data, actor);
  }

  /** Grava a ordem manual da lista inteira sem alterar a data de atualização. */
  async reorder(ids: string[]): Promise<void> {
    const index = await this.load();
    for (const [i, id] of ids.entries()) {
      const a = this.activity(index, id);
      const ordem = (i + 1) * 10;
      if (a.ordem !== ordem) await this.write(a, a.rev, { ordem }, index);
    }
  }

  /** Checkpoint é histórico imutável. Com `apply`, também atualiza a atividade/projeto. */
  async createCheckpoint(
    input: CheckpointInput,
    actor: Actor,
    apply?: { revisao_esperada: string; liberar?: boolean },
  ): Promise<{ id: string; aplicado: boolean; erro?: string }> {
    const index = await this.load();
    const project = this.project(index, required(input.projeto, 'Projeto'));
    const activity = input.atividade ? this.activity(index, input.atividade) : undefined;
    if (activity && activity.projeto !== project.id) throw new NexusError('INVALIDO', 'A atividade é de outro projeto.');
    checkEnums({ estado: required(input.estado, 'Estado') });
    if (actor.kind === 'agent') {
      this.inGrant(actor, project.id, project.id);
      need(actor, 'checkpoint');
      if (activity?.responsavel && !isSelf(activity.responsavel, actor)) {
        throw new NexusError('NEGADO', `A atividade é de ${activity.responsavel}.`);
      }
      if (apply && !activity) {
        throw new NexusError('NEGADO', 'Checkpoint não altera o projeto; para isso use propor_alteracao.');
      }
    }
    const data = {
      ...pick(input, ['solicitado', 'proxima_acao', 'motivo_bloqueio']),
      executado: list(input.executado),
      evidencias: list(input.evidencias),
      pendencias: list(input.pendencias),
      arquivos: list(input.arquivos),
      testes: list(input.testes),
      limitacoes: list(input.limitacoes),
    } as Record<string, unknown>;
    required(data.solicitado, 'O que foi solicitado');
    if (input.estado === 'bloqueado') required(data.motivo_bloqueio, 'Motivo do bloqueio');
    const patch: ActivityInput = { estado: input.estado };
    if (data.proxima_acao) patch.proxima_acao = data.proxima_acao as string;
    if (input.estado === 'bloqueado') patch.motivo_bloqueio = data.motivo_bloqueio as string;
    const target = activity ?? project;
    if (apply?.liberar) {
      if (!activity) throw new NexusError('INVALIDO', 'Só uma atividade pode ser liberada.');
      patch.estado = activity.estado === 'em-andamento' ? 'pausado' : activity.estado;
      Object.assign(patch, { responsavel: '', operacao_por: '', operacao_sinal_em: '', operacao_evidencia: '', operacao_sessao: '' });
    }
    if (apply) {
      // Valida tudo antes de criar o checkpoint, para não deixar histórico pela metade.
      if (apply.revisao_esperada !== target.rev) {
        throw new NexusError('CONFLITO', `A nota mudou desde a leitura (revisão atual ${target.rev}).`);
      }
      if (activity) {
        const evidence = { atividade: activity.id, evidencias: data.evidencias as string[], por: actor.name, criado_em: this.stamp() } as Checkpoint;
        this.authorizeActivity(activity, pick(patch, ACTIVITY_KEYS), actor);
        const withThis = { ...index, checkpoints: [evidence, ...index.checkpoints] };
        this.checkActivity(withThis, { ...activity, ...patch } as Activity, patch, actor, activity);
      }
    }
    const id = this.newId('checkpoint');
    const stamp = this.stamp();
    await this.createNote(`${await this.folderOf(project)}/Checkpoints`, `${stamp.slice(0, 10)} ${id}`, {
      nexus: 'checkpoint',
      id,
      projeto: project.id,
      atividade: activity?.id ?? '',
      estado: input.estado,
      ...data,
      por: actor.name,
      origem: actor.kind === 'agent' ? 'mcp' : 'interface',
      criado_em: stamp,
    });
    if (!apply) return { id, aplicado: false };
    try {
      if (activity) await this.updateActivity(activity.id, patch, apply.revisao_esperada, actor);
      else await this.updateProject(project.id, patch, apply.revisao_esperada, actor);
      return { id, aplicado: true };
    } catch (e) {
      return { id, aplicado: false, erro: (e as Error).message };
    }
  }

  async createDecision(input: DecisionInput, actor: Actor): Promise<string> {
    const index = await this.load();
    const project = this.project(index, required(input.projeto, 'Projeto'));
    if (input.atividade && this.activity(index, input.atividade).projeto !== project.id) {
      throw new NexusError('INVALIDO', 'A atividade é de outro projeto.');
    }
    if (actor.kind === 'agent') {
      this.inGrant(actor, project.id, project.id);
      need(actor, 'checkpoint');
    }
    const data = pick(input, ['titulo', 'decisao', 'motivo']);
    required(data.titulo, 'Título');
    required(data.decisao, 'Decisão');
    const id = this.newId('decisao');
    const stamp = this.stamp();
    await this.createNote(`${await this.folderOf(project)}/Decisoes`, `${fileName(data.titulo as string)} (${id.slice(4)})`, {
      nexus: 'decisao',
      id,
      projeto: project.id,
      atividade: input.atividade ?? '',
      ...data,
      situacao: 'vigente',
      por: actor.name,
      criado_em: stamp,
    });
    return id;
  }

  async createInstruction(
    input: { projeto: string; atividade?: string; tipo?: InstructionType; texto: string; para?: string },
    actor: Actor,
  ): Promise<string> {
    if (actor.kind !== 'user') throw new NexusError('NEGADO', 'Somente o usuário registra instruções.');
    const index = await this.load();
    const project = this.project(index, required(input.projeto, 'Projeto'));
    if (input.atividade) this.activity(index, input.atividade);
    const tipo = input.tipo ?? 'instrucao';
    if (!INSTRUCTION_TYPES.includes(tipo)) throw new NexusError('INVALIDO', 'Tipo de instrução inválido.');
    const data = pick(input, ['texto', 'para']);
    required(data.texto, 'Texto');
    const id = this.newId('instrucao');
    const stamp = this.stamp();
    await this.createNote(`${await this.folderOf(project)}/Instrucoes`, `${stamp.slice(0, 10)} ${id}`, {
      nexus: 'instrucao',
      id,
      projeto: project.id,
      atividade: input.atividade ?? '',
      tipo,
      ...data,
      situacao: 'registrada',
      por: actor.name,
      criado_em: stamp,
      atualizado: stamp,
    });
    return id;
  }

  /** A situação só avança; "recusada" e "aplicada" são finais. */
  async respondInstruction(id: string, situacao: InstructionStatus, resposta: string, expected: string, actor: Actor): Promise<void> {
    const index = await this.load();
    const current = index.instructions.find((i) => i.id === id);
    if (!current) throw new NexusError('NAO_ENCONTRADO', `Instrução "${id}" não encontrada.`);
    if (!INSTRUCTION_STATUS.includes(situacao)) throw new NexusError('INVALIDO', 'Situação inválida.');
    if (actor.kind === 'agent') {
      this.inGrant(actor, current.projeto, id);
      need(actor, 'progresso');
      if (current.para && !isSelf(current.para, actor)) throw new NexusError('NEGADO', `Esta instrução é para ${current.para}.`);
      const owner = index.activities.get(current.atividade)?.responsavel;
      if (owner && !isSelf(owner, actor)) throw new NexusError('NEGADO', `A instrução é de uma atividade de ${owner}.`);
      if (current.respondido_por && !isSelf(current.respondido_por, actor)) {
        throw new NexusError('NEGADO', `Já respondida por ${current.respondido_por}.`);
      }
      if (situacao === 'aplicada' && !(resposta || current.resposta)) {
        throw new NexusError('INVALIDO', 'Diga o que foi aplicado.');
      }
    }
    const rank = (s: InstructionStatus) => INSTRUCTION_STATUS.indexOf(s);
    if (current.situacao === 'recusada' || current.situacao === 'aplicada' || rank(situacao) <= rank(current.situacao)) {
      throw new NexusError('INVALIDO', `A instrução já está "${current.situacao}"; não pode voltar para "${situacao}".`);
    }
    const data = pick({ resposta: resposta || current.resposta }, ['resposta']);
    const by = actor.kind === 'agent' ? { respondido_por: actor.name } : {};
    await this.write(current, expected, { ...data, ...by, situacao, atualizado: this.stamp() }, index);
  }

  async createProposal(input: { alvo: string; mudanca: Record<string, unknown>; motivo?: string }, actor: Actor): Promise<string> {
    const index = await this.load();
    const target = index.activities.get(input.alvo) ?? index.projects.get(input.alvo);
    if (!target) throw new NexusError('NAO_ENCONTRADO', `Item "${input.alvo}" não encontrado.`);
    const project = target.kind === 'projeto' ? target : this.project(index, target.projeto);
    if (actor.kind === 'agent') {
      this.inGrant(actor, project.id, input.alvo);
      need(actor, 'propor');
    }
    const keys: readonly string[] =
      target.kind === 'projeto' ? PROJECT_KEYS : ACTIVITY_KEYS.filter((k) => !k.startsWith('operacao_'));
    const unknown = Object.keys(input.mudanca).filter((k) => !keys.includes(k) || k === 'arquivado');
    if (unknown.length) throw new NexusError('INVALIDO', `Campos que não podem ser propostos: ${unknown.join(', ')}.`);
    const change = pick(input.mudanca, keys);
    if (!Object.keys(change).length) throw new NexusError('INVALIDO', 'Proposta sem mudança.');
    checkEnums(change);
    const mudanca = JSON.stringify(change);
    if (mudanca.length > MAX_TEXT) throw new NexusError('INVALIDO', 'Mudança grande demais.');
    const id = this.newId('proposta');
    const stamp = this.stamp();
    await this.createNote(`${await this.folderOf(project)}/Propostas`, `${stamp.slice(0, 10)} ${id}`, {
      nexus: 'proposta',
      id,
      projeto: project.id,
      alvo: target.id,
      revisao_alvo: target.rev,
      mudanca,
      ...pick(input, ['motivo']),
      situacao: 'pendente',
      por: actor.name,
      criado_em: stamp,
      atualizado: stamp,
    });
    return id;
  }

  /** Aprovar aplica a mudança como usuário; se o alvo mudou, CONFLITO e a proposta continua pendente. */
  async resolveProposal(id: string, approve: boolean, expected: string, actor: Actor): Promise<void> {
    if (actor.kind !== 'user') throw new NexusError('NEGADO', 'Somente o usuário aprova ou rejeita propostas.');
    const index = await this.load();
    const current = index.proposals.find((p) => p.id === id);
    if (!current) throw new NexusError('NAO_ENCONTRADO', `Proposta "${id}" não encontrada.`);
    if (current.situacao !== 'pendente') throw new NexusError('INVALIDO', `A proposta já foi ${current.situacao}.`);
    if (current.rev !== expected) throw new NexusError('CONFLITO', 'A proposta mudou desde a leitura.');
    if (approve) {
      const activity = index.activities.get(current.alvo);
      if (activity) await this.updateActivity(activity.id, current.mudanca as ActivityInput, current.revisao_alvo, actor);
      else await this.updateProject(current.alvo, current.mudanca as ProjectInput, current.revisao_alvo, actor);
    }
    await this.write(current, expected, { situacao: approve ? 'aprovada' : 'rejeitada', atualizado: this.stamp() }, index);
    const project = index.projects.get(current.projeto);
    if (project) await this.record(project, 'proposta', current.alvo, approve ? 'aprovada' : 'rejeitada', actor);
  }

  blockReasons(index: Index, id: string): string[] {
    return blockReasons(this.activity(index, id), index.activities);
  }
}
