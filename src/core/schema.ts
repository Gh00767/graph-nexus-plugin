// Modelo de dados. Fonte de verdade = frontmatter das notas Markdown.

export const STATES = [
  'pendente',
  'em-andamento',
  'pausado',
  'bloqueado',
  'aguardando-confirmacao',
  'concluido',
  'desconhecido',
] as const;
export type State = (typeof STATES)[number];

export const STATE_LABEL: Record<State, string> = {
  pendente: 'Pendente',
  'em-andamento': 'Em andamento',
  pausado: 'Pausado',
  bloqueado: 'Bloqueado',
  'aguardando-confirmacao': 'Aguardando confirmação',
  concluido: 'Concluído',
  desconhecido: 'Estado desconhecido',
};

export const PRIORITIES = ['baixa', 'media', 'alta', 'critica'] as const;
export type Priority = (typeof PRIORITIES)[number];
export const PRIORITY_LABEL: Record<Priority, string> = {
  baixa: 'Baixa',
  media: 'Média',
  alta: 'Alta',
  critica: 'Crítica',
};

export type Kind = 'projeto' | 'atividade' | 'checkpoint' | 'decisao' | 'instrucao' | 'proposta';

export const INSTRUCTION_TYPES = ['instrucao', 'pausa', 'checkpoint'] as const;
export type InstructionType = (typeof INSTRUCTION_TYPES)[number];
export const INSTRUCTION_STATUS = ['registrada', 'recebida', 'em-analise', 'aceita', 'recusada', 'aplicada'] as const;
export type InstructionStatus = (typeof INSTRUCTION_STATUS)[number];
export type ProposalStatus = 'pendente' | 'aprovada' | 'rejeitada';
export const ID_PREFIX: Record<Kind, string> = {
  projeto: 'prj',
  atividade: 'atv',
  checkpoint: 'chk',
  decisao: 'dec',
  instrucao: 'ins',
  proposta: 'prp',
};

export interface Base {
  kind: Kind;
  id: string;
  path: string;
  rev: string;
  body: string;
}

export interface Project extends Base {
  kind: 'projeto';
  nome: string;
  descricao: string;
  objetivo: string;
  estado: State;
  prioridade: Priority;
  caminho: string;
  proxima_acao: string;
  motivo_bloqueio: string;
  restricoes: string[];
  arquivos: string[];
  referencias: string[];
  atualizado: string;
  responsavel: string;
  arquivado: boolean;
  icone: string;
  notas_relacionadas: string[];
}

export interface Activity extends Base {
  kind: 'atividade';
  projeto: string;
  titulo: string;
  estado: State;
  prioridade: Priority;
  depende_de: string[];
  resultado_esperado: string;
  para_dia: string;
  proxima_acao: string;
  motivo_bloqueio: string;
  arquivos: string[];
  atualizado: string;
  operacao_por: string;
  operacao_sinal_em: string;
  operacao_evidencia: string;
  operacao_sessao: string;
  responsavel: string;
  arquivado: boolean;
  ordem: number | null;
  descricao: string;
  evidencias: string[];
  estado_por: string; // 'usuario' ou a chave do agente que fez a última troca de estado
  estado_em: string;
}

export interface Checkpoint extends Base {
  kind: 'checkpoint';
  projeto: string;
  atividade: string;
  estado: State;
  solicitado: string;
  executado: string[];
  evidencias: string[];
  pendencias: string[];
  proxima_acao: string;
  motivo_bloqueio: string;
  por: string;
  origem: string;
  criado_em: string;
  arquivos: string[];
  testes: string[];
  limitacoes: string[];
}

export interface Decision extends Base {
  kind: 'decisao';
  projeto: string;
  atividade: string;
  titulo: string;
  decisao: string;
  motivo: string;
  situacao: 'vigente' | 'substituida';
  por: string;
  criado_em: string;
}

export interface Instruction extends Base {
  kind: 'instrucao';
  projeto: string;
  atividade: string;
  tipo: InstructionType;
  texto: string;
  para: string;
  situacao: InstructionStatus;
  resposta: string;
  respondido_por: string;
  por: string;
  criado_em: string;
  atualizado: string;
}

export interface Proposal extends Base {
  kind: 'proposta';
  projeto: string;
  alvo: string;
  revisao_alvo: string;
  mudanca: Record<string, unknown>;
  motivo: string;
  situacao: ProposalStatus;
  por: string;
  criado_em: string;
  atualizado: string;
}

export type Item = Project | Activity | Checkpoint | Decision | Instruction | Proposal;

export class NexusError extends Error {
  code: 'CONFLITO' | 'INVALIDO' | 'NAO_ENCONTRADO' | 'NEGADO' | 'BLOQUEADO';
  constructor(code: NexusError['code'], message: string) {
    super(message);
    this.code = code;
    this.name = 'NexusError';
  }
}

export function text(v: unknown): string {
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString();
  return '';
}

export function list(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(text).filter(Boolean);
  const one = text(v);
  return one ? [one] : [];
}

/** Converte frontmatter cru em item tipado. Nunca reescreve: valores inválidos viram avisos. */
export function toItem(
  raw: Record<string, unknown>,
  path: string,
  rev: string,
  body: string,
  warnings: string[],
): Item | null {
  const kind = text(raw.nexus) as Kind;
  if (!(kind in ID_PREFIX)) return null;
  const id = text(raw.id);
  if (!id) {
    warnings.push(`${path}: nota "${kind}" sem id; ignorada.`);
    return null;
  }
  const base = { id, path, rev, body };
  const state = (): State => {
    const v = text(raw.estado) as State;
    if (STATES.includes(v)) return v;
    warnings.push(`${path}: estado "${text(raw.estado)}" inválido ou ausente; lido como desconhecido.`);
    return 'desconhecido';
  };
  const prio = (): Priority => {
    const v = text(raw.prioridade) as Priority;
    if (PRIORITIES.includes(v)) return v;
    warnings.push(`${path}: prioridade "${text(raw.prioridade)}" inválida ou ausente; lida como média.`);
    return 'media';
  };
  if (kind === 'projeto') {
    return {
      ...base,
      kind,
      nome: text(raw.nome) || path.split('/').pop()!.replace(/\.md$/, ''),
      descricao: text(raw.descricao),
      objetivo: text(raw.objetivo),
      estado: state(),
      prioridade: prio(),
      caminho: text(raw.caminho) || path,
      proxima_acao: text(raw.proxima_acao),
      motivo_bloqueio: text(raw.motivo_bloqueio),
      restricoes: list(raw.restricoes),
      arquivos: list(raw.arquivos),
      referencias: list(raw.referencias),
      atualizado: text(raw.atualizado),
      responsavel: text(raw.responsavel),
      arquivado: text(raw.arquivado) === 'true',
      icone: text(raw.icone),
      notas_relacionadas: list(raw.notas_relacionadas),
    };
  }
  const projeto = text(raw.projeto);
  if (!projeto) {
    warnings.push(`${path}: "${kind}" sem projeto; ignorada.`);
    return null;
  }
  if (kind === 'atividade') {
    return {
      ...base,
      kind,
      projeto,
      titulo: text(raw.titulo) || id,
      estado: state(),
      prioridade: prio(),
      depende_de: list(raw.depende_de),
      resultado_esperado: text(raw.resultado_esperado),
      para_dia: text(raw.para_dia).slice(0, 10),
      proxima_acao: text(raw.proxima_acao),
      motivo_bloqueio: text(raw.motivo_bloqueio),
      arquivos: list(raw.arquivos),
      atualizado: text(raw.atualizado),
      operacao_por: text(raw.operacao_por),
      operacao_sinal_em: text(raw.operacao_sinal_em),
      operacao_evidencia: text(raw.operacao_evidencia),
      operacao_sessao: text(raw.operacao_sessao),
      responsavel: text(raw.responsavel),
      arquivado: text(raw.arquivado) === 'true',
      ordem: text(raw.ordem) && Number.isFinite(Number(raw.ordem)) ? Number(raw.ordem) : null,
      descricao: text(raw.descricao),
      evidencias: list(raw.evidencias),
      estado_por: text(raw.estado_por),
      estado_em: text(raw.estado_em),
    };
  }
  if (kind === 'checkpoint') {
    return {
      ...base,
      kind,
      projeto,
      atividade: text(raw.atividade),
      estado: state(),
      solicitado: text(raw.solicitado),
      executado: list(raw.executado),
      evidencias: list(raw.evidencias),
      pendencias: list(raw.pendencias),
      proxima_acao: text(raw.proxima_acao),
      motivo_bloqueio: text(raw.motivo_bloqueio),
      por: text(raw.por),
      origem: text(raw.origem),
      criado_em: text(raw.criado_em),
      arquivos: list(raw.arquivos),
      testes: list(raw.testes),
      limitacoes: list(raw.limitacoes),
    };
  }
  if (kind === 'instrucao') {
    const tipo = text(raw.tipo) as InstructionType;
    const situacao = text(raw.situacao) as InstructionStatus;
    return {
      ...base,
      kind,
      projeto,
      atividade: text(raw.atividade),
      tipo: INSTRUCTION_TYPES.includes(tipo) ? tipo : 'instrucao',
      texto: text(raw.texto),
      para: text(raw.para),
      situacao: INSTRUCTION_STATUS.includes(situacao) ? situacao : 'registrada',
      resposta: text(raw.resposta),
      respondido_por: text(raw.respondido_por),
      por: text(raw.por),
      criado_em: text(raw.criado_em),
      atualizado: text(raw.atualizado),
    };
  }
  if (kind === 'proposta') {
    let mudanca: Record<string, unknown> = {};
    try {
      const v = JSON.parse(text(raw.mudanca) || '{}') as unknown;
      if (v && typeof v === 'object' && !Array.isArray(v)) mudanca = v as Record<string, unknown>;
    } catch {
      warnings.push(`${path}: proposta com mudança ilegível.`);
    }
    const situacao = text(raw.situacao);
    return {
      ...base,
      kind,
      projeto,
      alvo: text(raw.alvo),
      revisao_alvo: text(raw.revisao_alvo),
      mudanca,
      motivo: text(raw.motivo),
      situacao: situacao === 'aprovada' || situacao === 'rejeitada' ? situacao : 'pendente',
      por: text(raw.por),
      criado_em: text(raw.criado_em),
      atualizado: text(raw.atualizado),
    };
  }
  return {
    ...base,
    kind,
    projeto,
    atividade: text(raw.atividade),
    titulo: text(raw.titulo) || id,
    decisao: text(raw.decisao),
    motivo: text(raw.motivo),
    situacao: text(raw.situacao) === 'substituida' ? 'substituida' : 'vigente',
    por: text(raw.por),
    criado_em: text(raw.criado_em),
  };
}
