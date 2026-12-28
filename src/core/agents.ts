// Estado dos agentes em dois eixos: conexão (presença) e execução (evidência). Regras puras.
import { operation } from './rules.ts';
import type { Activity } from './schema.ts';
import { agentKey, type Index } from './service.ts';

export const CONNECTED_MIN = 10;

/** Um arquivo por processo MCP, fora das notas: efêmero. */
export interface Presence {
  sessao: string;
  nome: string; // declarado pelo cliente; não é verificado
  iniciado_em: string;
  ultimo_contato: string;
  ultima_ferramenta: string;
  projeto: string;
  atividade: string;
  objetivo: string;
  acesso: string;
  encerrado_em: string;
  verificado?: boolean; // credencial conferida pelo servidor
}

export type Connection = 'conectado' | 'sem-contato' | 'desconectado';
export type Execution = 'ativa' | 'aguardando' | 'planejada' | 'pausada' | 'bloqueada' | 'concluida' | 'desconhecida';

export const CONNECTION_LABEL: Record<Connection, string> = {
  conectado: 'Conectado',
  'sem-contato': 'Sem contato recente',
  desconectado: 'Desconectado',
};

export const EXECUTION_LABEL: Record<Execution, string> = {
  ativa: 'Execução informada há pouco',
  aguardando: 'Aguardando sua resposta',
  planejada: 'Trabalho planejado',
  pausada: 'Pausado',
  bloqueada: 'Bloqueado',
  concluida: 'Concluído',
  desconhecida: 'Estado desconhecido',
};

export interface AgentView {
  chave: string;
  nome: string;
  conexao: Connection;
  execucao: Execution;
  explicacao: string;
  atividade?: Activity;
  presenca?: Presence; // sessão com contato mais recente
}

export function connection(p: Presence | undefined, now: Date): Connection {
  if (!p || p.encerrado_em) return 'desconectado';
  const age = now.getTime() - Date.parse(p.ultimo_contato);
  return age >= 0 && age <= CONNECTED_MIN * 60000 ? 'conectado' : 'sem-contato';
}

const NAMES: Record<string, string> = { claude: 'Claude', codex: 'Codex' };

export function agentViews(
  index: Index,
  presences: Presence[],
  now: Date,
  registered: { chave: string; nome: string }[] = [],
): AgentView[] {
  // Agente com credencial: nome exato. Os demais seguem pelo nome declarado.
  const keyOf = (name: string) => {
    const v = name.toLowerCase();
    return registered.find((r) => r.chave.toLowerCase() === v || r.nome.toLowerCase() === v)?.chave ?? agentKey(name);
  };
  const keys = new Set(registered.length ? registered.map((r) => r.chave) : ['claude', 'codex']);
  for (const p of presences) keys.add(keyOf(p.nome));
  const open = [...index.activities.values()].filter((a) => !a.arquivado);
  return [...keys].map((chave) => {
    const sessions = presences
      .filter((p) => keyOf(p.nome) === chave)
      .sort((a, b) => b.ultimo_contato.localeCompare(a.ultimo_contato));
    const presenca = sessions.find((p) => !p.encerrado_em) ?? sessions[0];
    const mine = open.filter(
      (a) => (a.responsavel && keyOf(a.responsavel) === chave) || (a.operacao_por && keyOf(a.operacao_por) === chave),
    );
    const live = mine.find((a) => a.operacao_por && keyOf(a.operacao_por) === chave && operation(a, now).status === 'informada');
    const view = (execucao: Execution, atividade: Activity | undefined, explicacao: string): AgentView => ({
      chave,
      nome: registered.find((r) => r.chave === chave)?.nome ?? NAMES[chave] ?? presenca?.nome ?? chave,
      conexao: connection(presenca, now),
      execucao,
      explicacao,
      atividade,
      presenca,
    });
    if (live) return view('ativa', live, operation(live, now).texto);
    const by = (estado: string) => mine.find((a) => a.estado === estado);
    const rules: [string, Execution, string][] = [
      ['aguardando-confirmacao', 'aguardando', 'Entregou e espera a sua confirmação.'],
      ['bloqueado', 'bloqueada', 'Há atividade bloqueada.'],
      ['pausado', 'pausada', 'Há atividade pausada.'],
      ['em-andamento', 'desconhecida', 'Marcada em andamento, sem sinal recente: não há como afirmar que está executando.'],
      ['pendente', 'planejada', 'Há atividade atribuída, ainda não iniciada.'],
      ['concluido', 'concluida', 'Atividades atribuídas concluídas.'],
    ];
    for (const [estado, execucao, why] of rules) {
      const a = by(estado);
      if (a) return view(execucao, a, why);
    }
    return view('desconhecida', undefined, 'Nenhuma atividade atribuída.');
  });
}
