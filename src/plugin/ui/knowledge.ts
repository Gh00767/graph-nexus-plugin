// Notas associadas ao projeto e suas relações (Obsidian e, quando presente, Graph Connect). Somente leitura.
import { TFile } from 'obsidian';
import type { Project } from '../../core/schema.ts';
import { notePath, relations } from '../../interop/connect.ts';
import { button, clickable, muted, section, when } from './components.ts';
import type { Ui } from './types.ts';

export function knowledge(ui: Ui, body: HTMLElement, p: Project): void {
  const { app } = ui.plugin;
  const c = ui.connect;
  const s = section(body, 'Notas relacionadas', p.notas_relacionadas.length);
  const bar = s.createDiv({ cls: 'gn-toolbar' });
  button(bar, 'link', 'Associar nota', () => ui.plugin.associateNote(p));
  if (c.ativo) button(bar, 'git-fork', 'Abrir Graph Connect', () => void ui.plugin.openConnect());
  muted(
    s,
    !c.instalado
      ? 'Graph Connect não instalado: mostrando apenas links do Obsidian.'
      : `Graph Connect ${c.versao} ${c.ativo ? 'ativo' : 'instalado, desativado'}${c.suporte === 'nao-testado' ? ' (versão não testada: relações tratadas como links comuns)' : ''}.`,
  );
  if (!p.notas_relacionadas.length) muted(s, 'Nenhuma nota associada. Associe documentação para que os agentes a encontrem.');
  for (const link of p.notas_relacionadas) {
    const path = notePath(link);
    const file = app.metadataCache.getFirstLinkpathDest(path.replace(/\.md$/, ''), p.path);
    const card = s.createDiv({ cls: 'gn-card' });
    const top = card.createDiv({ cls: 'gn-card-top' });
    top.createSpan({ cls: 'gn-card-title', text: file?.basename ?? path });
    button(top, 'unlink', 'Remover associação', () => ui.plugin.unlinkNote(p, link), { iconOnly: true });
    if (!(file instanceof TFile)) {
      card.createDiv({ cls: 'gn-reason', text: 'Nota ausente ou movida.' });
      continue;
    }
    muted(card, `${file.path} · modificada ${when(new Date(file.stat.mtime).toISOString())} UTC`);
    clickable(card, () => ui.openNote(file.path));
    const rel = card.createDiv({ cls: 'gn-rel' });
    const back = Object.entries(app.metadataCache.resolvedLinks).filter(([, to]) => file.path in to).map(([from]) => from);
    void app.vault.cachedRead(file).then((text) => {
      for (const r of relations(text, c.suporte === 'suportado').slice(0, 12)) {
        const chip = rel.createSpan({ cls: 'gn-badge', text: `${r.tipo ? `${r.tipo}: ` : '→ '}${r.alvo}` });
        if (r.origem === 'connect') chip.addClass('gn-from-connect');
        chip.title = r.origem === 'connect' ? 'Relação escrita pelo Graph Connect' : 'Link do Obsidian';
        clickable(chip, () => {
          const target = app.metadataCache.getFirstLinkpathDest(r.alvo, file.path);
          if (target) ui.openNote(target.path);
        });
      }
      for (const from of back.slice(0, 8)) {
        const chip = rel.createSpan({ cls: 'gn-badge gn-muted', text: `← ${from.split('/').pop()!.replace(/\.md$/, '')}` });
        clickable(chip, () => ui.openNote(from));
      }
    });
  }
}
