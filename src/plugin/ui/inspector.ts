// Painel lateral: edita um campo por vez, com a revisão lida. Em conflito, o texto digitado fica.
import { PRIORITIES, PRIORITY_LABEL, STATES, STATE_LABEL, NexusError, type Activity, type Project } from '../../core/schema.ts';
import { blockReasons, dependencies, dependents } from '../../core/rules.ts';
import { button, muted, section, when } from './components.ts';
import { renderTimeline, timeline } from './history.ts';
import type { Ui } from './types.ts';

type Kind = 'text' | 'area' | 'lines' | 'state' | 'priority' | 'date';

export function inspector(ui: Ui, root: HTMLElement, id: string, close: () => void, refresh: () => void): void {
  const item: Activity | Project | undefined = ui.index.activities.get(id) ?? ui.index.projects.get(id);
  const head = root.createDiv({ cls: 'gn-card-top' });
  head.createSpan({ cls: 'gn-section-title', text: !item ? 'Item' : item.kind === 'projeto' ? 'Projeto' : 'Atividade' });
  button(head, 'x', 'Fechar painel', close, { iconOnly: true });
  if (!item) return void muted(root, 'Item não encontrado.');
  const isActivity = item.kind === 'atividade';
  let rev = item.rev;
  let pendingBlock = false;
  const error = root.createDiv({ cls: 'gn-error' });
  error.setAttribute('role', 'alert');

  const save = async (patch: Record<string, unknown>) => {
    error.empty();
    try {
      if (isActivity) await ui.plugin.service.updateActivity(item.id, patch, rev, ui.plugin.actor());
      else await ui.plugin.service.updateProject(item.id, patch, rev, ui.plugin.actor());
      const i = await ui.plugin.service.load();
      rev = (i.activities.get(item.id) ?? i.projects.get(item.id))?.rev ?? rev;
      pendingBlock = false;
      ui.plugin.refresh();
    } catch (e) {
      const conflict = e instanceof NexusError && e.code === 'CONFLITO';
      error.setText(conflict ? 'A nota mudou por fora. Seu texto continua aqui; copie se precisar e recarregue.' : (e as Error).message);
      if (conflict) button(error, 'refresh-cw', 'Recarregar', refresh);
    }
  };

  const values = item as unknown as Record<string, unknown>;
  let target: HTMLElement = root;
  const group = (name: string) => {
    const box = root.createEl('details', { cls: 'gn-group' });
    box.open = !ui.state.secoesFechadas.includes(name);
    box.createEl('summary', { cls: 'gn-section-title', text: name });
    box.addEventListener('toggle', () => {
      // O navegador também dispara "toggle" ao montar a seção aberta: só grava mudança real.
      if (box.open !== ui.state.secoesFechadas.includes(name)) return;
      const closed = ui.state.secoesFechadas.filter((x) => x !== name);
      ui.state.secoesFechadas = box.open ? closed : [...closed, name];
      ui.plugin.applyUi({ secoesFechadas: ui.state.secoesFechadas });
    });
    target = box.createDiv({ cls: 'gn-group-body' });
    return target;
  };
  const field = (key: string, label: string, kind: Kind = 'text') => {
    const wrap = target.createDiv({ cls: 'gn-field' });
    wrap.createEl('label', { cls: 'gn-muted', text: label });
    const value = Array.isArray(values[key]) ? (values[key] as string[]).join('\n') : String(values[key] ?? '');
    let el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    if (kind === 'state' || kind === 'priority') {
      el = wrap.createEl('select', { cls: 'dropdown' });
      const options = kind === 'state' ? STATES.map((s) => [s, STATE_LABEL[s]]) : PRIORITIES.map((p) => [p, PRIORITY_LABEL[p]]);
      for (const [v, text] of options) el.createEl('option', { value: v!, text: text! });
    } else if (kind === 'area' || kind === 'lines') {
      el = wrap.createEl('textarea');
      el.rows = 3;
    } else {
      el = wrap.createEl('input', { type: kind === 'date' ? 'date' : 'text' });
    }
    el.value = value;
    el.dataset.field = key;
    el.setAttribute('aria-label', label);
    el.addEventListener('change', () => {
      const v = kind === 'lines' ? el.value.split('\n').map((x) => x.trim()).filter(Boolean) : el.value;
      if (key === 'estado' && v === 'bloqueado' && !values.motivo_bloqueio) {
        pendingBlock = true;
        error.setText('Escreva o motivo do bloqueio para concluir a mudança.');
        root.querySelector<HTMLInputElement>('[data-field="motivo_bloqueio"]')?.focus();
        return;
      }
      void save({ [key]: v, ...(key === 'motivo_bloqueio' && pendingBlock ? { estado: 'bloqueado' } : {}) });
    });
  };

  field(isActivity ? 'titulo' : 'nome', isActivity ? 'Título' : 'Nome');
  group('Situação');
  field('estado', 'Estado', 'state');
  field('prioridade', 'Prioridade', 'priority');
  field('responsavel', 'Responsável (você, claude, codex…)');
  field('proxima_acao', 'Próxima ação');
  field('motivo_bloqueio', 'Motivo do bloqueio');
  group('Detalhes');
  field('descricao', 'Descrição', 'area');
  if (item.kind === 'atividade') {
    field('resultado_esperado', 'Resultado esperado', 'area');
    field('para_dia', 'Dia planejado', 'date');
    field('evidencias', 'Evidências (uma por linha)', 'lines');
    for (const r of blockReasons(item, ui.index.activities)) root.createDiv({ cls: 'gn-reason', text: r });
    const deps = group('Dependências');
    const list = dependencies(item, ui.index.activities);
    const after = dependents(item.id, ui.index.activities);
    if (!list.length && !after.length) muted(deps, 'Nenhuma.');
    for (const d of list) button(deps, 'corner-down-right', `Depende de ${ui.index.activities.get(d.id)?.titulo ?? d.id}`, () => ui.inspect(d.id));
    for (const d of after) button(deps, 'corner-up-left', `Liberará ${d.titulo}`, () => ui.inspect(d.id));
  } else {
    field('objetivo', 'Objetivo', 'area');
    field('icone', 'Ícone (um emoji)');
    field('notas_relacionadas', 'Notas relacionadas (uma por linha)', 'lines');
  }
  const bar = root.createDiv({ cls: 'gn-toolbar' });
  if (item.kind === 'atividade') button(bar, 'pencil', 'Edição completa', () => ui.plugin.editActivity(ui.index, item));
  else button(bar, 'folder-open', 'Abrir página', () => ui.set({ section: 'projetos', project: item.id }));
  button(bar, 'file-text', 'Nota', () => ui.openNote(item.path));
  muted(root, `Atualizado ${when(item.atualizado)} UTC · ${item.id}`);
  const h = section(root, 'Histórico');
  const own = timeline(ui, item.kind === 'projeto' ? item.id : item.projeto, '').filter(
    (e) => item.kind === 'projeto' || e.titulo.includes(item.titulo) || ui.index.checkpoints.some((c) => c.id === e.key && c.atividade === item.id),
  );
  renderTimeline(ui, h, own, 6);
}
