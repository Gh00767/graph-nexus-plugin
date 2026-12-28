/** Tradução da interface. O código é escrito em português; em inglês, os textos do plugin são trocados na tela. */
import en from './i18n-en.json';

export type LanguageChoice = 'auto' | 'pt' | 'en';
const KEY = 'graph-nexus-language';
const exact = new Map<string, string>();
const patterns: [RegExp, string[]][] = [];
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const split = (s: string) => s.split(/\$\{(?:[^{}]|\{[^{}]*\})*\}/);
for (const [pt, english] of Object.entries(en as Record<string, string>)) {
  const parts = split(pt);
  if (parts.length === 1) exact.set(pt, english);
  else if (parts.join('').length > 3) patterns.push([new RegExp('^' + parts.map(esc).join('([\\s\\S]*?)') + '$'), split(english)]);
}

export const languageChoice = (): LanguageChoice => (window.localStorage.getItem(KEY) as LanguageChoice | null) ?? 'auto';
export function language(): 'pt' | 'en' {
  const c = languageChoice();
  if (c !== 'auto') return c;
  const app = window.localStorage.getItem('language') ?? '';
  return app.startsWith('pt') || navigator.language.startsWith('pt') ? 'pt' : 'en';
}
export function tr(text: string): string {
  if (language() === 'pt') return text;
  const core = text.trim();
  if (!core) return text;
  let out = exact.get(core);
  if (out === undefined) {
    for (const [re, parts] of patterns) {
      const m = core.match(re);
      if (m) { out = parts.reduce((acc, part, i) => acc + part + (i + 1 < parts.length ? tr(m[i + 1] ?? '') : ''), ''); break; }
    }
  }
  if (out === undefined && core.startsWith('prioridade ') && core.includes(', ')) out = core.split(', ').map(tr).join(', ');
  return out === undefined ? text : text.replace(core, out);
}

const ROOTS = '[data-type^="graph-nexus"], .modal-container, .notice-container, .vertical-tab-content, .menu';
const ATTRS = ['placeholder', 'aria-label', 'title'];
const inScope = (el: Element) => !!el.closest(ROOTS + ', [data-graph-nexus]');
function translateNode(node: Node): void {
  const el = node instanceof Element ? node : node.parentElement;
  if (!el || !inScope(el) || el.closest('textarea, input[type="text"], .cm-editor, .markdown-rendered')) {
    if (!(node instanceof Element)) return;
  }
  if (node.nodeType === Node.TEXT_NODE) {
    const value = node.nodeValue ?? '', out = tr(value);
    if (out !== value) node.nodeValue = out;
    return;
  }
  if (!(node instanceof Element)) return;
  if (inScope(node)) for (const a of ATTRS) {
    const value = node.getAttribute(a);
    if (value) { const out = tr(value); if (out !== value) node.setAttribute(a, out); }
  }
  if (node.matches('.cm-editor, .markdown-rendered')) return;
  node.childNodes.forEach(translateNode);
}
/** Traduz um bloco já montado (a tela de configurações pode não ficar no documento observado). */
export function translate(el: HTMLElement): void {
  el.dataset.graphNexus = '1';
  if (language() === 'en') translateNode(el);
}
/** Observa a tela enquanto o plugin está ativo. Devolve a função que desliga. */
export function startTranslation(): () => void {
  const observer = new MutationObserver((list) => {
    if (language() === 'pt') return;
    for (const m of list) {
      if (m.type === 'childList') m.addedNodes.forEach(translateNode);
      else translateNode(m.target);
    }
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  translateNode(document.body);
  return () => observer.disconnect();
}
export function setLanguage(choice: LanguageChoice): void { window.localStorage.setItem(KEY, choice); }
