// Porta do Vault API. A revisão é conferida dentro de Vault.process (atômico no Obsidian).
import { TFile, type App } from 'obsidian';
import type { Port } from '../core/port.ts';
import { inScope, type Config } from '../core/scope.ts';

export class ObsidianPort implements Port {
  app: App;
  config: () => Config;

  constructor(app: App, config: () => Config) {
    this.app = app;
    this.config = config;
  }

  private file(path: string): TFile {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile) || !inScope(path, this.config())) throw new Error(`Nota não encontrada no escopo: ${path}`);
    return f;
  }

  async list(): Promise<string[]> {
    const cfg = this.config();
    return this.app.vault
      .getMarkdownFiles()
      .map((f) => f.path)
      .filter((p) => inScope(p, cfg));
  }

  async stamp(path: string): Promise<string> {
    const s = this.file(path).stat;
    return `${s.mtime}:${s.size}`;
  }

  async read(path: string): Promise<string> {
    return this.app.vault.read(this.file(path));
  }

  async process(path: string, fn: (content: string) => string): Promise<void> {
    await this.app.vault.process(this.file(path), fn);
  }

  async create(path: string, content: string): Promise<void> {
    if (!inScope(path, this.config())) throw new Error(`Caminho fora do escopo: ${path}`);
    const parts = path.split('/').slice(0, -1);
    for (let i = 1; i <= parts.length; i++) {
      const dir = parts.slice(0, i).join('/');
      if (!this.app.vault.getAbstractFileByPath(dir)) {
        await this.app.vault.createFolder(dir).catch((e: Error) => {
          if (!/exists/i.test(e.message)) throw e;
        });
      }
    }
    await this.app.vault.create(path, content);
  }
}
