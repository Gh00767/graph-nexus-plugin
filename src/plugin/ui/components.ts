// Peças compartilhadas pelas telas. Só createEl/setText (nada de innerHTML).
import { setIcon, setTooltip } from 'obsidian';
import { agentKey } from '../../core/service.ts';
import { PRIORITY_LABEL, STATE_LABEL, type Priority, type State } from '../../core/schema.ts';

export const STATE_ICON: Record<State, string> = {
  pendente: 'circle',
  'em-andamento': 'play-circle',
  pausado: 'pause-circle',
  bloqueado: 'octagon-alert',
  'aguardando-confirmacao': 'hourglass',
  concluido: 'check-circle-2',
  desconhecido: 'help-circle',
};

export function button(parent: HTMLElement, icon: string, label: string, onClick: (e: MouseEvent) => void, opts: { iconOnly?: boolean; cls?: string } = {}): HTMLButtonElement {
  const b = parent.createEl('button', { cls: `gn-btn ${opts.cls ?? ''}` });
  setIcon(b.createSpan({ cls: 'gn-ico' }), icon);
  if (opts.iconOnly) setTooltip(b, label);
  else b.createSpan({ text: label });
  b.setAttribute('aria-label', label);
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick(e);
  });
  return b;
}

export function stateBadge(parent: HTMLElement, state: State): void {
  const s = parent.createSpan({ cls: `gn-badge gn-state-${state}` });
  setIcon(s.createSpan(), STATE_ICON[state]);
  s.createSpan({ text: STATE_LABEL[state] });
}

export function prioBadge(parent: HTMLElement, priority: Priority): void {
  const p = parent.createSpan({ cls: `gn-badge gn-prio-${priority}` });
  p.createSpan({ cls: 'gn-bars', text: { baixa: '▮▯▯▯', media: '▮▮▯▯', alta: '▮▮▮▯', critica: '▮▮▮▮' }[priority] });
  p.createSpan({ text: PRIORITY_LABEL[priority] });
}

export function section(root: HTMLElement, title: string, count?: number): HTMLElement {
  const s = root.createDiv({ cls: 'gn-section' });
  s.createDiv({ cls: 'gn-section-title', text: count === undefined ? title : `${title} · ${count}` });
  return s;
}

export function muted(parent: HTMLElement, text: string): HTMLElement {
  return parent.createDiv({ cls: 'gn-muted', text });
}

/** Cartão clicável, acessível por teclado. */
export function clickable(el: HTMLElement, open: () => void, menu?: (e: MouseEvent) => void): void {
  el.addClass('gn-click');
  el.tabIndex = 0;
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    open();
  });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target === el) open();
  });
  if (menu)
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      menu(e);
    });
}

export function select(parent: HTMLElement, label: string, options: [string, string][], value: string, onChange: (v: string) => void): HTMLSelectElement {
  const s = parent.createEl('select', { cls: 'dropdown gn-select' });
  s.setAttribute('aria-label', label);
  setTooltip(s, label);
  for (const [v, text] of options) s.createEl('option', { value: v, text });
  s.value = options.some(([v]) => v === value) ? value : (options[0]?.[0] ?? '');
  s.addEventListener('change', () => onChange(s.value));
  return s;
}

export const when = (v: string) => (v ? v.slice(0, 16).replace('T', ' ') : '');

/** Quem fez: Gabriel (interface), Claude, Codex, Sistema ou desconhecida. */
export function originLabel(por: string, user: string): string {
  if (!por) return 'Origem desconhecida';
  if (por === user) return user === 'usuario' ? 'Você' : user;
  const k = agentKey(por);
  return k === 'claude' ? 'Claude' : k === 'codex' ? 'Codex' : k === 'sistema' ? 'Sistema' : por;
}
