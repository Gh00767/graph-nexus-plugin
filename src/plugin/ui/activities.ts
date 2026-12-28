import { rank } from '../../core/rules.ts';
import { PRIORITIES, PRIORITY_LABEL, STATES, STATE_LABEL, type Activity, type State } from '../../core/schema.ts';
import { button, muted, section, select } from './components.ts';
import { activityCard } from './cards.ts';
import { matches, type Ui, type UiState } from './types.ts';

const byOrder = (a: Activity, b: Activity) =>
  (a.ordem ?? Infinity) - (b.ordem ?? Infinity) || rank(b.prioridade) - rank(a.prioridade) || a.titulo.localeCompare(b.titulo);

/** Um único filtro para todas as visões. */
export function filtered(ui: Ui, projectId = ''): Activity[] {
  const s = ui.state;
  return [...ui.index.activities.values()]
    .filter(
      (a) =>
        (s.arquivados || !a.arquivado) &&
        (!(projectId || s.fProjeto) || a.projeto === (projectId || s.fProjeto)) &&
        (s.fEstado === '' || (s.fEstado === 'abertas' ? a.estado !== 'concluido' : a.estado === s.fEstado)) &&
        (!s.fPrioridade || a.prioridade === s.fPrioridade) &&
        (!s.fResponsavel || a.responsavel === s.fResponsavel) &&
        matches(ui.search, a.titulo, a.descricao, a.proxima_acao, a.responsavel, ui.index.projects.get(a.projeto)?.nome ?? ''),
    )
    .sort(byOrder);
}

export function activities(ui: Ui, root: HTMLElement): void {
  const { index, state } = ui;
  const bar = root.createDiv({ cls: 'gn-toolbar' });
  const views = bar.createDiv({ cls: 'gn-segment' });
  for (const [v, label] of [['lista', 'Lista'], ['kanban', 'Kanban'], ['projeto', 'Por projeto'], ['prioridade', 'Por prioridade']] as const) {
    const b = views.createEl('button', { text: label, cls: state.view === v ? 'is-active' : '' });
    b.dataset.view = v;
    b.addEventListener('click', () => ui.set({ view: v }));
  }
  const filter = (label: string, key: keyof UiState, options: [string, string][]) =>
    (select(bar, label, options, state[key] as string, (v) => ui.set({ [key]: v })).dataset.filter = key);
  filter('Projeto', 'fProjeto', [['', 'Todos os projetos'], ...[...index.projects.values()].map((p): [string, string] => [p.id, p.nome])]);
  if (state.view !== 'kanban') filter('Estado', 'fEstado', [['abertas', 'Abertas'], ['', 'Todos os estados'], ...STATES.map((s): [string, string] => [s, STATE_LABEL[s]])]);
  filter('Prioridade', 'fPrioridade', [['', 'Todas as prioridades'], ...PRIORITIES.map((p): [string, string] => [p, PRIORITY_LABEL[p]])]);
  const people = [...new Set([...index.activities.values()].map((a) => a.responsavel).filter(Boolean))];
  if (people.length) filter('Responsável', 'fResponsavel', [['', 'Todos os responsáveis'], ...people.map((p): [string, string] => [p, p])]);
  button(bar, state.arquivados ? 'archive-restore' : 'archive', state.arquivados ? 'Ocultar arquivadas' : 'Mostrar arquivadas', () => ui.set({ arquivados: !state.arquivados }), { iconOnly: true });
  button(bar, 'plus', 'Nova atividade', () => ui.plugin.editActivity(index, undefined, state.fProjeto), { cls: 'gn-right' });

  if (state.view === 'kanban') return kanban(ui, root);
  const list = filtered(ui);
  if (!list.length) return void muted(root, 'Nenhuma atividade com esses filtros.');
  if (state.view === 'lista') {
    const s = section(root, 'Atividades', list.length);
    for (const a of list) draggableCard(ui, s, a, list);
    return;
  }
  const groups: [string, Activity[]][] =
    state.view === 'projeto'
      ? [...index.projects.values()].map((p) => [p.nome, list.filter((a) => a.projeto === p.id)])
      : [...PRIORITIES].reverse().map((p) => [PRIORITY_LABEL[p], list.filter((a) => a.prioridade === p)]);
  for (const [title, items] of groups) {
    if (!items.length) continue;
    const s = section(root, title, items.length);
    for (const a of items) activityCard(ui, s, a, [], state.view !== 'projeto');
  }
}

const COLUMNS: State[] = ['pendente', 'em-andamento', 'pausado', 'bloqueado', 'aguardando-confirmacao', 'concluido'];

function kanban(ui: Ui, root: HTMLElement): void {
  const saved = ui.state.fEstado;
  ui.state.fEstado = '';
  const list = filtered(ui);
  ui.state.fEstado = saved;
  const board = root.createDiv({ cls: 'gn-kanban' });
  for (const state of COLUMNS) {
    const col = board.createDiv({ cls: 'gn-col' });
    col.dataset.state = state;
    const items = list.filter((a) => a.estado === state);
    const head = col.createDiv({ cls: `gn-col-head gn-state-${state}` });
    head.createSpan({ cls: 'gn-col-name', text: STATE_LABEL[state] });
    head.createSpan({ cls: 'gn-count', text: String(items.length) });
    if (state === 'pendente') button(head, 'plus', 'Nova atividade', () => ui.plugin.editActivity(ui.index, undefined, ui.state.fProjeto), { iconOnly: true, cls: 'gn-right' });
    for (const a of items) draggableCard(ui, col, a, items);
    dropTarget(ui, col, (id) => move(ui, id, state, items.map((a) => a.id), items.length));
  }
}

function draggableCard(ui: Ui, parent: HTMLElement, a: Activity, siblings: Activity[]): void {
  const card = activityCard(ui, parent, a);
  card.draggable = true;
  card.addEventListener('dragstart', (e) => {
    e.dataTransfer?.setData('text/gn-activity', a.id);
    card.addClass('is-dragging');
    ui.dragging(true);
  });
  card.addEventListener('dragend', () => {
    card.removeClass('is-dragging');
    ui.dragging(false);
  });
  dropTarget(ui, card, (id) => {
    const ids = siblings.map((x) => x.id);
    move(ui, id, ui.state.view === 'kanban' ? a.estado : undefined, ids, ids.filter((x) => x !== id).indexOf(a.id));
  });
}

function dropTarget(ui: Ui, el: HTMLElement, onDrop: (id: string) => void): void {
  el.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types.includes('text/gn-activity')) return;
    e.preventDefault();
    e.stopPropagation();
    el.addClass('is-over');
  });
  el.addEventListener('dragleave', () => el.removeClass('is-over'));
  el.addEventListener('drop', (e) => {
    const id = e.dataTransfer?.getData('text/gn-activity');
    if (!id) return;
    e.preventDefault();
    e.stopPropagation();
    el.removeClass('is-over');
    ui.dragging(false);
    onDrop(id);
  });
}

/** Solta `id` na posição `at`; se mudou de coluna, muda o estado antes de gravar a ordem. */
function move(ui: Ui, id: string, state: State | undefined, ids: string[], at: number): void {
  const a = ui.index.activities.get(id);
  if (!a) return;
  const order = ids.filter((x) => x !== id);
  order.splice(Math.max(0, at), 0, id);
  const apply = (patch: { estado?: State; motivo_bloqueio?: string }) =>
    ui.run(async () => {
      if (patch.estado) await ui.plugin.service.updateActivity(id, patch, a.rev, ui.plugin.actor());
      await ui.plugin.service.reorder(order);
    });
  if (!state || state === a.estado) void apply({});
  else if (state === 'bloqueado' && !a.motivo_bloqueio) ui.plugin.askBlockReason(a.titulo, (motivo) => apply({ estado: state, motivo_bloqueio: motivo }));
  else void apply({ estado: state });
}
