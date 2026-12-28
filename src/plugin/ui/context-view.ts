import { Notice } from 'obsidian';
import { LEVELS, SECTIONS, SECTION_LABEL, buildContext, toMarkdown, type Level } from '../../core/context.ts';
import { button, muted, select } from './components.ts';
import type { Ui } from './types.ts';

const LEVEL_LABEL: Record<Level, string> = { minimo: 'Essencial', normal: 'Operacional', completo: 'Completo' };

export function contextView(ui: Ui, root: HTMLElement): void {
  const { index, state } = ui;
  const list = [...index.projects.values()].filter((p) => !p.arquivado);
  const p = index.projects.get(state.ctxProject) ?? list[0];
  if (!p) return void muted(root, 'Crie um projeto para preparar contexto.');
  const activity = index.activities.get(state.ctxActivity)?.projeto === p.id ? state.ctxActivity : '';
  const bar = root.createDiv({ cls: 'gn-toolbar' });
  select(bar, 'Projeto', list.map((x): [string, string] => [x.id, x.nome]), p.id, (v) => ui.set({ ctxProject: v, ctxActivity: '' }));
  select(bar, 'Atividade', [['', 'Projeto inteiro'], ...[...index.activities.values()].filter((a) => a.projeto === p.id && !a.arquivado).map((a): [string, string] => [a.id, a.titulo])], activity, (v) => ui.set({ ctxActivity: v }));
  select(bar, 'Nível', LEVELS.map((l): [string, string] => [l, LEVEL_LABEL[l]]), state.ctxLevel, (v) => ui.set({ ctxLevel: v as Level })).dataset.ctx = 'nivel';
  select(bar, 'Formato', [['markdown', 'Markdown'], ['json', 'JSON']], state.ctxFormat, (v) => ui.set({ ctxFormat: v as 'json' })).dataset.ctx = 'formato';

  const checks = root.createDiv({ cls: 'gn-checksrow' });
  for (const sec of SECTIONS) {
    const label = checks.createEl('label');
    const c = label.createEl('input', { type: 'checkbox' });
    c.checked = !state.ctxOff.includes(sec);
    c.addEventListener('change', () => ui.set({ ctxOff: c.checked ? state.ctxOff.filter((x) => x !== sec) : [...state.ctxOff, sec] }));
    label.appendText(` ${SECTION_LABEL[sec]}`);
  }

  const ctx = buildContext(index, { projectId: p.id, activityId: activity || undefined, level: state.ctxLevel, incluir: SECTIONS.filter((x) => !state.ctxOff.includes(x)) });
  const text = state.ctxFormat === 'json' ? JSON.stringify(ctx, null, 2) : toMarkdown(ctx);
  for (const w of ctx.desatualizado) root.createDiv({ cls: 'gn-reason', text: w });
  const tools = root.createDiv({ cls: 'gn-toolbar' });
  tools.createSpan({ cls: 'gn-muted gn-size', text: `${text.length} caracteres (≈ ${Math.ceil(text.length / 4)} tokens) · ${ctx.fontes.length} fontes` });
  button(tools, 'copy', 'Copiar', () => void navigator.clipboard.writeText(text).then(() => new Notice('Contexto copiado.')), { cls: 'gn-right gn-primary' });
  const preview = root.createEl('textarea', { cls: 'gn-preview' });
  preview.readOnly = true;
  preview.value = text;
  preview.setAttribute('aria-label', 'Pré-visualização do contexto');
  const src = root.createEl('details', { cls: 'gn-section' });
  src.createEl('summary', { cls: 'gn-section-title', text: `Fontes originais · ${ctx.fontes.length}` });
  for (const f of ctx.fontes) {
    const a = src.createEl('a', { cls: 'gn-row', text: `${f.caminho} · revisão ${f.revisao}` });
    a.addEventListener('click', () => ui.openNote(f.caminho));
  }
}
