// Regras puras: dependências, bloqueio derivado, operação informada e sugestão de prioridade.
import { PRIORITIES, PRIORITY_LABEL, type Activity, type Priority, type Project } from './schema.ts';

export const OPERATION_TTL_MIN = 15;

export type ById = Map<string, Activity>;

export interface Dependency {
  id: string;
  titulo: string;
  estado: string;
  aberta: boolean;
}

export function dependencies(a: Activity, all: ById): Dependency[] {
  return a.depende_de.map((id) => {
    const d = all.get(id);
    return d
      ? { id, titulo: d.titulo, estado: d.estado, aberta: d.estado !== 'concluido' }
      : { id, titulo: '(não encontrada)', estado: 'desconhecido', aberta: true };
  });
}

export function dependents(id: string, all: ById): Activity[] {
  return [...all.values()].filter((a) => a.depende_de.includes(id));
}

/** A atividade `from` alcança `target` seguindo dependências? */
function reaches(from: string[], target: string, all: ById): boolean {
  const seen = new Set<string>();
  const stack = [...from];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === target) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(all.get(id)?.depende_de ?? []));
  }
  return false;
}

export function createsCycle(id: string, deps: string[], all: ById): boolean {
  return reaches(deps, id, all);
}

export function inCycle(a: Activity, all: ById): boolean {
  return reaches(a.depende_de, a.id, all);
}

export function blockReasons(a: Activity, all: ById): string[] {
  const out: string[] = [];
  if (a.estado === 'bloqueado') out.push(a.motivo_bloqueio || 'Bloqueada sem motivo informado.');
  if (a.estado !== 'concluido') {
    if (inCycle(a, all)) out.push('Dependência circular.');
    for (const d of dependencies(a, all)) if (d.aberta) out.push(`Depende de "${d.titulo}" (${d.id}).`);
  }
  return out;
}

export interface Operation {
  status: 'nenhuma' | 'informada' | 'desconhecida';
  texto: string;
}

/** O Nexus não observa processos: no máximo relata um sinal recente informado por um agente. */
export function operation(a: Activity, now: Date): Operation {
  if (!a.operacao_por && !a.operacao_sinal_em) return { status: 'nenhuma', texto: 'Nenhuma operação informada.' };
  const at = Date.parse(a.operacao_sinal_em);
  const min = Math.floor((now.getTime() - at) / 60000);
  if (!Number.isFinite(at) || !a.operacao_evidencia || min < 0 || min > OPERATION_TTL_MIN) {
    return { status: 'desconhecida', texto: 'Operação desconhecida (sinal vencido ou sem evidência).' };
  }
  return {
    status: 'informada',
    texto: `Informada por ${a.operacao_por || 'agente'} há ${min} min (não verificada): ${a.operacao_evidencia}`,
  };
}

export function rank(p: Priority): number {
  return PRIORITIES.indexOf(p);
}

export function localDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export interface Suggestion {
  atividade: Activity;
  prioridade_efetiva: Priority;
  motivos: string[];
}

export function suggest(all: ById, projects: Map<string, Project>, now: Date, projectId?: string): Suggestion[] {
  const today = localDay(now);
  const effective = (a: Activity, seen = new Set<string>()): number => {
    seen.add(a.id);
    let r = rank(a.prioridade);
    for (const d of dependents(a.id, all)) {
      if (d.estado !== 'concluido' && !seen.has(d.id)) r = Math.max(r, effective(d, seen));
    }
    return r;
  };
  const rows = [...all.values()]
    .filter((a) => {
      const p = projects.get(a.projeto);
      if (a.arquivado || !p || p.arquivado || p.estado === 'pausado' || p.estado === 'concluido' || p.estado === 'bloqueado') return false;
      if (projectId && a.projeto !== projectId) return false;
      if (['concluido', 'bloqueado', 'pausado', 'aguardando-confirmacao'].includes(a.estado)) return false;
      return blockReasons(a, all).length === 0;
    })
    .map((a) => {
      const eff = effective(a);
      const due = a.para_dia !== '' && a.para_dia <= today;
      const unlocks = dependents(a.id, all).filter((d) => d.estado !== 'concluido').length;
      const project = rank(projects.get(a.projeto)!.prioridade);
      const motivos = [`prioridade ${PRIORITY_LABEL[PRIORITIES[eff]!].toLowerCase()}${eff > rank(a.prioridade) ? ' (herdada de quem depende dela)' : ''}`];
      if (due) motivos.push(a.para_dia < today ? `dia planejado vencido (${a.para_dia})` : 'planejada para hoje');
      if (unlocks) motivos.push(`desbloqueia ${unlocks}`);
      return { a, eff, due: due ? 1 : 0, project, unlocks, motivos };
    });
  rows.sort(
    (x, y) =>
      y.eff - x.eff || y.due - x.due || y.project - x.project || y.unlocks - x.unlocks || x.a.id.localeCompare(y.a.id),
  );
  return rows.map((r) => ({ atividade: r.a, prioridade_efetiva: PRIORITIES[r.eff]!, motivos: r.motivos }));
}
