// Porta de sistema de arquivos: restrita ao cofre e ao escopo acompanhado.
import { createHash } from 'node:crypto';
import { mkdir, open, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import type { Port } from '../core/port.ts';
import { inScope, normalizeConfig, safeNotePath, type Config } from '../core/scope.ts';
import { NexusError } from '../core/schema.ts';

const PLUGIN_DATA = ['.obsidian', 'plugins', 'graph-nexus', 'data.json'];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Relida a cada chamada. Sem data.json válido, nada é permitido. */
export async function readConfig(vault: string, configDir = '.obsidian'): Promise<Config> {
  try {
    const raw = JSON.parse(await readFile(join(vault, configDir, ...PLUGIN_DATA.slice(1)), 'utf8'));
    return normalizeConfig(raw);
  } catch {
    return { ...normalizeConfig({}), agentAccess: 'off' };
  }
}

export class FsPort implements Port {
  vault: string;
  config: () => Config | Promise<Config>;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(vault: string, config: () => Config | Promise<Config>) {
    this.vault = resolve(vault);
    this.config = config;
  }

  /** Resolve dentro do cofre e do escopo; recusa links/junções que saiam do cofre. */
  private async full(path: string): Promise<string> {
    if (!inScope(path, await this.config())) throw new NexusError('NEGADO', `Caminho fora do escopo acompanhado: ${path}`);
    const target = join(this.vault, ...path.split('/'));
    const root = await realpath(this.vault);
    let probe = target;
    for (;;) {
      try {
        const real = await realpath(probe);
        if (real !== root && !real.startsWith(root + sep)) throw new NexusError('NEGADO', `Caminho sai do cofre: ${path}`);
        return target;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
        probe = dirname(probe);
      }
    }
  }

  async list(): Promise<string[]> {
    const cfg = await this.config();
    const out = new Set<string>();
    const walk = async (rel: string): Promise<void> => {
      let entries;
      try {
        entries = await readdir(join(this.vault, ...rel.split('/')), { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (e.name.startsWith('.') || e.isSymbolicLink()) continue;
        const child = `${rel}/${e.name}`;
        if (e.isDirectory()) await walk(child);
        else if (inScope(child, cfg)) out.add(child);
      }
    };
    for (const folder of [cfg.base, ...cfg.folders]) {
      if (folder.split('/').every((s) => s !== '..' && !s.startsWith('.'))) await walk(folder);
    }
    for (const note of cfg.notes) {
      if (!inScope(note, cfg)) continue;
      try {
        if ((await stat(join(this.vault, ...note.split('/')))).isFile()) out.add(note);
      } catch {
        /* nota removida */
      }
    }
    return [...out];
  }

  /** Nota associada a um projeto pelo usuário: lida mesmo fora do escopo, sem sair do cofre. */
  async readLinked(path: string): Promise<string | null> {
    if (!safeNotePath(path)) return null;
    try {
      const target = await realpath(join(this.vault, ...path.split('/')));
      if (!target.startsWith((await realpath(this.vault)) + sep)) return null;
      return await readFile(target, 'utf8');
    } catch {
      return null;
    }
  }

  async stamp(path: string): Promise<string> {
    const s = await stat(await this.full(path));
    return `${s.mtimeMs}:${s.size}`;
  }

  async read(path: string): Promise<string> {
    return readFile(await this.full(path), 'utf8');
  }

  /** Serializa escritas deste processo e, por lockfile, entre processos (Claude, Codex…). */
  private locked<T>(fn: () => Promise<T>): Promise<T> {
    const run = async () => {
      const key = createHash('sha1').update(this.vault.toLowerCase()).digest('hex').slice(0, 16);
      const lock = join(tmpdir(), `graph-nexus-${key}.lock`);
      let handle;
      for (let i = 0; !handle; i++) {
        try {
          handle = await open(lock, 'wx');
        } catch (e) {
          if (i > 200) throw new NexusError('CONFLITO', 'Outra escrita está em andamento; tente de novo.');
          try {
            if (Date.now() - (await stat(lock)).mtimeMs > 30000) await rm(lock, { force: true });
          } catch {
            /* liberado entre as chamadas */
          }
          await sleep(25);
        }
      }
      try {
        return await fn();
      } finally {
        await handle.close();
        await rm(lock, { force: true });
      }
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => {});
    return next;
  }

  process(path: string, fn: (content: string) => string): Promise<void> {
    return this.locked(async () => {
      const file = await this.full(path);
      const before = await readFile(file, 'utf8');
      const after = fn(before);
      const tmp = join(dirname(file), `.nexus-${process.pid}-${Date.now()}.tmp`);
      await writeFile(tmp, after, { encoding: 'utf8', flag: 'wx' });
      try {
        // Última conferência: o Obsidian ou o usuário podem ter salvo nesse intervalo.
        if ((await readFile(file, 'utf8')) !== before) {
          throw new NexusError('CONFLITO', 'A nota mudou durante a escrita. Releia e tente de novo.');
        }
        for (let i = 0; ; i++) {
          try {
            await rename(tmp, file);
            break;
          } catch (e) {
            if (i >= 10 || !['EPERM', 'EBUSY', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
            await sleep(50);
          }
        }
      } finally {
        await rm(tmp, { force: true });
      }
    });
  }

  create(path: string, content: string): Promise<void> {
    return this.locked(async () => {
      const file = await this.full(path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, content, { encoding: 'utf8', flag: 'wx' });
    });
  }
}
