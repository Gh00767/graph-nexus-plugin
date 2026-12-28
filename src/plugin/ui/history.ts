import { STATE_LABEL } from '../../core/schema.ts';
import { clickable, muted, originLabel, select, when } from './components.ts';
import { matches, type Ui } from './types.ts';

export interface Entry {
  key: string;
  em: string;
  projeto: string;
  tipo: string;
  titulo: string;
  linhas: string[];
  origem: string;
  open: () => void;
}

/** Linha do tempo: eventos do histórico, checkpoints, decisões, instruções e propostas. */
export function timeline(ui: Ui, project: string, origin: string): Entry[] {
  const { index } = ui;
  const user = ui.plugin.config.userName;
  const name = (id: string) => index.activities.get(id)?.titulo ?? index.projects.get(id)?.nome ?? id;
  const note = (path: string) => () => ui.openNote(path);
  const list: Entry[] = [
    ...index.events.map((e, i) => ({
      key: `e${i}${e.em}`,
      em: e.em,
      projeto: e.projeto,
      tipo: e.tipo,
      titulo: `${name(e.alvo)}: ${e.tipo} ${e.detalhe}`.trim(),
      linhas: [],
      origem: originLabel(e.por, user),
      open: () => ui.inspect(e.alvo),
    })),
    ...index.checkpoints.map((c) => ({
      key: c.id,
      em: c.criado_em,
      projeto: c.projeto,
      tipo: 'checkpoint',
      titulo: `Checkpoint: ${c.solicitado}`,
      linhas: [
        `Estado: ${STATE_LABEL[c.estado]}`,
        ...(['executado', 'pendencias', 'arquivos', 'testes', 'limitacoes', 'evidencias'] as const)
          .filter((k) => c[k].length)
          .map((k) => `${{ executado: 'Feito', pendencias: 'Falta', arquivos: 'Arquivos', testes: 'Testes', limitacoes: 'Limitações', evidencias: 'Evidências' }[k]}: ${c[k].join('; ')}`),
        ...(c.proxima_acao ? [`Como retomar: ${c.proxima_acao}`] : []),
      ],
      origem: originLabel(c.por, user),
      open: note(c.path),
    })),
    ...index.decisions.map((d) => ({
      key: d.id,
      em: d.criado_em,
      projeto: d.projeto,
      tipo: 'decisão',
      titulo: `Decisão: ${d.titulo}`,
      linhas: [d.decisao, ...(d.motivo ? [`Motivo: ${d.motivo}`] : [])],
      origem: originLabel(d.por, user),
      open: note(d.path),
    })),
    ...index.instructions.map((x) => ({
      key: x.id,
      em: x.criado_em,
      projeto: x.projeto,
      tipo: 'instrução',
      titulo: `Instrução (${x.situacao}): ${x.texto}`,
      linhas: x.resposta ? [`Resposta: ${x.resposta}`] : [],
      origem: originLabel(x.por, user),
      open: note(x.path),
    })),
    ...index.proposals.map((p) => ({
      key: p.id,
      em: p.criado_em,
      projeto: p.projeto,
      tipo: 'proposta',
      titulo: `Proposta (${p.situacao}) para ${name(p.alvo)}`,
      linhas: p.motivo ? [p.motivo] : [],
      origem: originLabel(p.por, user),
      open: note(p.path),
    })),
  ];
  return list
    .filter((e) => (!project || e.projeto === project) && (!origin || e.origem === origin) && matches(ui.search, e.titulo, ...e.linhas))
    .sort((a, b) => b.em.localeCompare(a.em));
}

export function history(ui: Ui, root: HTMLElement): void {
  const { index, state } = ui;
  const bar = root.createDiv({ cls: 'gn-toolbar' });
  select(bar, 'Projeto', [['', 'Todos os projetos'], ...[...index.projects.values()].map((p): [string, string] => [p.id, p.nome])], state.hProjeto, (v) => ui.set({ hProjeto: v }));
  const origins = [...new Set(timeline(ui, state.hProjeto, '').map((e) => e.origem))];
  select(bar, 'Origem', [['', 'Todas as origens'], ...origins.map((o): [string, string] => [o, o])], state.hOrigem, (v) => ui.set({ hOrigem: v }));
  renderTimeline(ui, root, timeline(ui, state.hProjeto, state.hOrigem), 120);
}

export function renderTimeline(ui: Ui, root: HTMLElement, list: Entry[], max: number): void {
  if (!list.length) return void muted(root, 'Nada registrado com esses filtros.');
  const line = root.createDiv({ cls: 'gn-timeline' });
  let day = '';
  for (const e of list.slice(0, max)) {
    if (e.em.slice(0, 10) !== day) {
      day = e.em.slice(0, 10);
      line.createDiv({ cls: 'gn-section-title', text: day });
    }
    const item = line.createDiv({ cls: 'gn-event' });
    if (ui.fresh(e.key)) item.addClass('gn-enter');
    item.createDiv({ text: e.titulo });
    for (const l of e.linhas) muted(item, l);
    muted(item, `${when(e.em).slice(11)} UTC · ${e.origem} · ${ui.index.projects.get(e.projeto)?.nome ?? ''}`);
    clickable(item, e.open);
  }
  if (list.length > max) muted(root, `Mais ${list.length - max} registros anteriores nas notas.`);
}
