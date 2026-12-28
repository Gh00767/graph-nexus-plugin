import { operation } from '../../core/rules.ts';
import { dependents } from '../../core/rules.ts';
import { agentKey } from '../../core/service.ts';
import type { Project, State } from '../../core/schema.ts';
import { STATE_LABEL } from '../../core/schema.ts';
import { button, clickable, muted, prioBadge, section, stateBadge, when } from './components.ts';
import { activityCard, progress, projectCard } from './cards.ts';
import { renderTimeline, timeline } from './history.ts';
import { knowledge } from './knowledge.ts';
import { matches, type Ui, type UiState } from './types.ts';

export function projects(ui: Ui, root: HTMLElement): void {
  const p = ui.index.projects.get(ui.state.project);
  if (p) return page(ui, root, p);
  const bar = root.createDiv({ cls: 'gn-toolbar' });
  button(bar, ui.state.arquivados ? 'archive-restore' : 'archive', ui.state.arquivados ? 'Ocultar arquivados' : 'Mostrar arquivados', () => ui.set({ arquivados: !ui.state.arquivados }), { iconOnly: true });
  const compact = ui.state.projetosCompactos;
  button(bar, compact ? 'layout-grid' : 'rows-3', compact ? 'Cartões detalhados' : 'Cartões compactos', () => ui.set({ projetosCompactos: !compact }), { iconOnly: true });
  button(bar, 'folder-plus', 'Novo projeto', () => ui.plugin.editProject(), { cls: 'gn-right' });
  const all = [...ui.index.projects.values()]
    .filter((x) => (ui.state.arquivados || !x.arquivado) && matches(ui.search, x.nome, x.descricao, x.objetivo, x.proxima_acao))
    .sort((a, b) => a.nome.localeCompare(b.nome));
  const groups: [string, Project[]][] = [
    ['Projetos', all.filter((x) => x.estado !== 'pausado' && x.estado !== 'concluido')],
    ['Pausados', all.filter((x) => x.estado === 'pausado')],
    ['Concluídos', all.filter((x) => x.estado === 'concluido')],
  ];
  if (!all.length) muted(root, 'Nenhum projeto encontrado.');
  for (const [title, list] of groups) {
    if (!list.length) continue;
    const s = section(root, title, list.length);
    const grid = s.createDiv({ cls: 'gn-grid' });
    for (const x of list) projectCard(ui, grid, x, compact);
  }
}

const TABS: [UiState['projectTab'], string][] = [
  ['resumo', 'Resumo'],
  ['atividades', 'Atividades'],
  ['conhecimento', 'Conhecimento'],
  ['continuidade', 'Continuidade'],
];

function page(ui: Ui, root: HTMLElement, p: Project): void {
  const bar = root.createDiv({ cls: 'gn-toolbar' });
  button(bar, 'arrow-left', 'Voltar', () => ui.set({ project: '' }));
  button(bar, 'pencil', 'Editar', () => ui.plugin.editProject(p));
  const current = ui.plugin.config.projetoAtual === p.id;
  if (!p.arquivado) button(bar, current ? 'pin-off' : 'pin', current ? 'Desmarcar atual' : 'Usar como atual', () => {
    ui.plugin.config.projetoAtual = current ? '' : p.id;
    void ui.plugin.saveConfig();
  });
  button(bar, 'flag', 'Checkpoint', () => ui.plugin.newCheckpoint(ui.index, p.id));
  button(bar, 'gavel', 'Decisão', () => ui.plugin.newDecision(p.id));
  button(bar, 'send', 'Instrução', () => ui.plugin.newInstruction(p.id));
  button(bar, 'clipboard-list', 'Contexto', () => ui.plugin.showContext(ui.index, p.id));
  button(bar, 'file-text', 'Nota', () => ui.openNote(p.path));
  button(bar, p.arquivado ? 'archive-restore' : 'archive', p.arquivado ? 'Desarquivar' : 'Arquivar', () => ui.plugin.archiveProject(p), { iconOnly: true, cls: 'gn-right' });

  const head = root.createDiv({ cls: `gn-card gn-edge-${p.prioridade}` });
  head.dataset.id = p.id;
  clickable(head, () => ui.inspect(p.id));
  head.createDiv({ cls: 'gn-h', text: `${p.icone ? `${p.icone} ` : ''}${p.nome}` });
  const row = head.createDiv({ cls: 'gn-badges' });
  stateBadge(row, p.estado);
  if (ui.plugin.config.projetoAtual === p.id) row.createSpan({ cls: 'gn-badge gn-current-badge', text: 'Projeto atual' });
  prioBadge(row, p.prioridade);
  const { done, total } = progress(ui, p.id);
  row.createSpan({ cls: 'gn-muted', text: total ? `${done} concluídas, ${total - done} restantes` : 'sem atividades' });

  const tabs = root.createDiv({ cls: 'gn-segment' });
  for (const [k, label] of TABS) {
    const b = tabs.createEl('button', { text: label, cls: ui.state.projectTab === k ? 'is-active' : '' });
    b.dataset.ptab = k;
    b.addEventListener('click', () => ui.set({ projectTab: k }));
  }
  const body = root.createDiv({ cls: 'gn-section' });
  const fields = (parent: HTMLElement, rows: [string, string][]) => {
    const dl = parent.createDiv({ cls: 'gn-fields' });
    for (const [label, v] of rows) {
      dl.createDiv({ cls: 'gn-muted', text: label });
      dl.createDiv({ text: v || '—' });
    }
  };
  const list = (title: string, items: string[]) => {
    const s = section(body, title, items.length);
    if (!items.length) muted(s, 'Nada registrado.');
    for (const x of items) s.createDiv({ cls: 'gn-row', text: x });
  };
  const acts = [...ui.index.activities.values()].filter((a) => a.projeto === p.id && !a.arquivado);

  if (ui.state.projectTab === 'resumo') {
    fields(body, [
      ['Objetivo', p.objetivo],
      ['Descrição', p.descricao],
      ['Próxima ação', p.proxima_acao],
      ['Responsável', p.responsavel],
      ['Bloqueio', p.motivo_bloqueio],
      ['Pasta ou nota principal', p.caminho],
      ['Restrições', p.restricoes.join('; ')],
      ['Última atualização', when(p.atualizado)],
    ]);
  } else if (ui.state.projectTab === 'atividades') {
    button(body, 'plus', 'Nova atividade', () => ui.plugin.editActivity(ui.index, undefined, p.id));
    const groups: State[] = ['em-andamento', 'aguardando-confirmacao', 'bloqueado', 'pausado', 'pendente', 'desconhecido', 'concluido'];
    if (!acts.length) muted(body, 'Nenhuma atividade.');
    for (const g of groups) {
      const items = acts.filter((a) => a.estado === g).sort((a, b) => (a.ordem ?? Infinity) - (b.ordem ?? Infinity) || a.titulo.localeCompare(b.titulo));
      if (!items.length) continue;
      const s = section(body, STATE_LABEL[g], items.length);
      for (const a of items) {
        const d = dependents(a.id, ui.index.activities);
        activityCard(ui, s, a, d.length ? [`Dependem desta: ${d.map((x) => x.titulo).join(', ')}`] : [], false);
      }
    }
  } else if (ui.state.projectTab === 'conhecimento') {
    knowledge(ui, body, p);
    list('Arquivos relevantes', p.arquivos);
    list('Referências', p.referencias);
    const decisions = ui.index.decisions.filter((d) => d.projeto === p.id);
    const s = section(body, 'Decisões técnicas', decisions.length);
    if (!decisions.length) muted(s, 'Nenhuma decisão registrada.');
    for (const d of decisions) {
      const c = s.createDiv({ cls: 'gn-card' });
      c.createDiv({ cls: 'gn-card-title', text: d.titulo });
      c.createDiv({ text: d.decisao });
      muted(c, `${when(d.criado_em)} UTC · ${d.por} · ${d.situacao}`);
      clickable(c, () => ui.openNote(d.path));
    }
  } else {
    const last = ui.index.checkpoints.find((c) => c.projeto === p.id);
    const general = ui.index.checkpoints.find((c) => c.projeto === p.id && !c.atividade);
    const live = acts.filter((a) => operation(a, new Date()).status === 'informada');
    fields(body, [
      ['Contexto atual', live.length ? live.map((a) => `${a.titulo} (${agentKey(a.operacao_por)})`).join('; ') : 'Nenhuma execução com sinal recente'],
      ['Próxima ação', general?.proxima_acao || p.proxima_acao],
      ['Pendências conhecidas', last?.pendencias.join('; ') ?? ''],
      ['Último resultado comprovado', last?.evidencias.length ? `${last.executado.join('; ')} — evidências: ${last.evidencias.join('; ')}` : 'Nenhum checkpoint com evidência'],
    ]);
    renderTimeline(ui, section(body, 'Histórico'), timeline(ui, p.id, ''), 40);
  }
}
