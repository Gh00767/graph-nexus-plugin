import { Menu, setIcon } from 'obsidian';
import { blockReasons, dependencies, operation } from '../../core/rules.ts';
import { PRIORITIES, PRIORITY_LABEL, STATES, STATE_LABEL, type Activity, type Project } from '../../core/schema.ts';
import { button, clickable, muted, prioBadge, stateBadge } from './components.ts';
import type { Ui } from './types.ts';

export function activityMenu(ui: Ui, a: Activity, e: MouseEvent): void {
  const menu = new Menu();
  const save = (patch: Parameters<Ui['plugin']['service']['updateActivity']>[1]) =>
    void ui.run(() => ui.plugin.service.updateActivity(a.id, patch, a.rev, ui.plugin.actor()), 'Atividade atualizada.');
  menu.addItem((i) => i.setTitle('Editar').setIcon('pencil').onClick(() => ui.plugin.editActivity(ui.index, a)));
  menu.addItem((i) => i.setTitle('Registrar checkpoint').setIcon('flag').onClick(() => ui.plugin.newCheckpoint(ui.index, a.projeto, a.id)));
  menu.addItem((i) => i.setTitle('Nova instrução ao agente').setIcon('send').onClick(() => ui.plugin.newInstruction(a.projeto, a.id)));
  menu.addItem((i) => i.setTitle('Preparar contexto').setIcon('clipboard-list').onClick(() => ui.plugin.showContext(ui.index, a.projeto, a.id)));
  menu.addItem((i) => i.setTitle('Abrir nota').setIcon('file-text').onClick(() => ui.openNote(a.path)));
  menu.addSeparator();
  for (const p of PRIORITIES)
    menu.addItem((i) => i.setTitle(`Prioridade: ${PRIORITY_LABEL[p]}`).setChecked(a.prioridade === p).onClick(() => save({ prioridade: p })));
  menu.addSeparator();
  for (const s of STATES)
    if (s !== 'desconhecido' && s !== 'bloqueado')
      menu.addItem((i) => i.setTitle(`Estado: ${STATE_LABEL[s]}`).setChecked(a.estado === s).onClick(() => save({ estado: s })));
  menu.addSeparator();
  menu.addItem((i) => i.setTitle(a.arquivado ? 'Desarquivar' : 'Arquivar').setIcon('archive').onClick(() => save({ arquivado: !a.arquivado })));
  menu.showAtMouseEvent(e);
}

export function activityCard(ui: Ui, parent: HTMLElement, a: Activity, extra: string[] = [], project = true): HTMLElement {
  const card = parent.createDiv({ cls: `gn-card gn-edge-${a.prioridade}` });
  card.dataset.id = a.id;
  if (ui.fresh(a.id)) card.addClass('gn-enter');
  if (ui.inspected === a.id) card.addClass('is-selected');
  clickable(card, () => ui.inspect(a.id), (e) => activityMenu(ui, a, e));
  const top = card.createDiv({ cls: 'gn-card-top' });
  top.createSpan({ cls: 'gn-card-title', text: a.titulo });
  const bar = top.createSpan({ cls: 'gn-card-actions' });
  button(bar, 'pencil', 'Editar', () => ui.plugin.editActivity(ui.index, a), { iconOnly: true });
  button(bar, 'more-horizontal', 'Mais ações', (e) => activityMenu(ui, a, e), { iconOnly: true });
  const row = card.createDiv({ cls: 'gn-badges' });
  stateBadge(row, a.estado);
  prioBadge(row, a.prioridade);
  if (project) row.createSpan({ cls: 'gn-muted', text: ui.index.projects.get(a.projeto)?.nome ?? '(projeto não encontrado)' });
  if (a.responsavel) row.createSpan({ cls: 'gn-muted', text: `@${a.responsavel}` });
  if (a.arquivado) row.createSpan({ cls: 'gn-muted', text: 'arquivada' });
  if (a.proxima_acao) card.createDiv({ cls: 'gn-next gn-clamp', text: a.proxima_acao });
  const waits = dependencies(a, ui.index.activities).length;
  if (waits) {
    const d = row.createSpan({ cls: 'gn-muted gn-deps' });
    setIcon(d.createSpan({ cls: 'gn-ico' }), 'git-branch');
    d.createSpan({ text: `${waits} dependência${waits > 1 ? 's' : ''}` });
  }
  for (const r of blockReasons(a, ui.index.activities)) card.createDiv({ cls: 'gn-reason', text: r });
  const op = operation(a, new Date());
  if (op.status === 'informada') muted(card, op.texto);
  for (const x of extra) muted(card, x);
  return card;
}

export function progress(ui: Ui, projectId: string): { done: number; total: number } {
  const acts = [...ui.index.activities.values()].filter((a) => a.projeto === projectId && !a.arquivado);
  return { done: acts.filter((a) => a.estado === 'concluido').length, total: acts.length };
}

export function projectCard(ui: Ui, parent: HTMLElement, p: Project, compact = false): void {
  const card = parent.createDiv({ cls: `gn-card gn-project gn-edge-${p.prioridade}` });
  card.dataset.id = p.id;
  if (ui.fresh(p.id)) card.addClass('gn-enter');
  if (ui.inspected === p.id) card.addClass('is-selected');
  clickable(card, () => ui.set({ section: 'projetos', project: p.id }));
  const { done, total } = progress(ui, p.id);
  const top = card.createDiv({ cls: 'gn-card-top' });
  const icon = top.createSpan({ cls: 'gn-pico' });
  if (p.icone) icon.setText(p.icone);
  else setIcon(icon, 'folder-kanban');
  const name = top.createDiv({ cls: 'gn-pname' });
  name.createDiv({ cls: 'gn-card-title', text: p.nome });
  name.createDiv({ cls: 'gn-muted', text: total ? `${done}/${total} concluídas` : 'sem atividades' });
  const actions = top.createSpan({ cls: 'gn-card-actions' });
  button(actions, 'panel-right', 'Ver detalhes', () => ui.inspect(p.id), { iconOnly: true });
  button(actions, 'plus', 'Nova atividade', () => ui.plugin.editActivity(ui.index, undefined, p.id), { iconOnly: true });
  if (total) {
    const track = card.createDiv({ cls: 'gn-progress' });
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-valuenow', String(Math.round((done / total) * 100)));
    track.setAttribute('aria-label', 'Atividades concluídas');
    track.createDiv().style.width = `${(done / total) * 100}%`;
  }
  const row = card.createDiv({ cls: 'gn-badges' });
  stateBadge(row, p.estado);
  prioBadge(row, p.prioridade);
  if (p.arquivado) row.createSpan({ cls: 'gn-muted', text: 'arquivado' });
  if (p.motivo_bloqueio) card.createDiv({ cls: 'gn-reason', text: p.motivo_bloqueio });
  if (compact) return;
  if (p.descricao || p.objetivo) card.createDiv({ cls: 'gn-muted gn-clamp', text: p.descricao || p.objetivo });
  if (p.proxima_acao) card.createDiv({ cls: 'gn-next gn-clamp', text: p.proxima_acao });
  muted(card, `Atualizado ${p.atualizado.slice(0, 10)}`);
}
