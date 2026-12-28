// Presença efêmera deste processo, lida pela interface. Não é nota e não é prova de execução.
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Presence } from '../core/agents.ts';

export class PresenceFile {
  readonly data: Presence;
  private dir: string;
  private written = 0;
  private dirty = false;

  constructor(vault: string, configDir: string) {
    this.dir = join(vault, configDir, 'plugins', 'graph-nexus', 'agentes');
    const now = new Date().toISOString();
    this.data = {
      sessao: randomBytes(4).toString('hex'),
      nome: 'agente',
      iniciado_em: now,
      ultimo_contato: now,
      ultima_ferramenta: '',
      projeto: '',
      atividade: '',
      objetivo: '',
      acesso: '',
      encerrado_em: '',
    };
  }

  touch(patch: Partial<Presence>): void {
    for (const [k, v] of Object.entries(patch)) {
      if (k !== 'ultima_ferramenta' && this.data[k as keyof Presence] !== v) this.dirty = true;
    }
    Object.assign(this.data, patch, { ultimo_contato: new Date().toISOString() });
    if (this.dirty || Date.now() - this.written > 60000) this.save();
  }

  close(): void {
    if (!this.written) return;
    this.data.encerrado_em = new Date().toISOString();
    this.save();
  }

  private save(): void {
    try {
      mkdirSync(this.dir, { recursive: true });
      writeFileSync(join(this.dir, `${this.data.sessao}.json`), JSON.stringify(this.data), 'utf8');
      this.written = Date.now();
      this.dirty = false;
    } catch {
      /* presença é opcional */
    }
  }
}
