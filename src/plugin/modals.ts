// Formulários e escolha de nota.
import { FuzzySuggestModal, Modal, Setting, type App, type TFile } from 'obsidian';
import { NexusError, PRIORITIES, PRIORITY_LABEL, STATES, STATE_LABEL } from '../core/schema.ts';

export interface Field {
  key: string;
  label: string;
  type?: 'text' | 'area' | 'lines' | 'select' | 'date' | 'multi';
  options?: [string, string][];
  help?: string;
}

export const stateOptions: [string, string][] = STATES.map((s) => [s, STATE_LABEL[s]]);
export const priorityOptions: [string, string][] = PRIORITIES.map((p) => [p, PRIORITY_LABEL[p]]);

export type Values = Record<string, string | string[]>;

/** Modal genérico. Em erro (ex.: conflito) continua aberto, sem perder o que foi digitado. */
export class FormModal extends Modal {
  private values: Values = {};
  private heading: string;
  private fields: Field[];
  private initial: object;
  private submit: (v: Values) => Promise<unknown>;

  constructor(app: App, heading: string, fields: Field[], initial: object, submit: (v: Values) => Promise<unknown>) {
    super(app);
    this.heading = heading;
    this.fields = fields;
    this.initial = initial;
    this.submit = submit;
  }

  onOpen(): void {
    this.setTitle(this.heading);
    this.modalEl.addClass('gn-modal');
    const init = this.initial as Record<string, unknown>;
    for (const f of this.fields) {
      const type = f.type ?? 'text';
      const raw = init[f.key];
      const value: string | string[] =
        type === 'multi' ? [...((raw as string[]) ?? [])] : Array.isArray(raw) ? raw.join('\n') : String(raw ?? '');
      this.values[f.key] = value;
      const row = new Setting(this.contentEl).setName(f.label);
      if (f.help) row.setDesc(f.help);
      const set = (v: string) => (this.values[f.key] = v);
      if (type === 'select') {
        row.addDropdown((d) => {
          for (const [k, label] of f.options ?? []) d.addOption(k, label);
          if (!value && f.options?.length) this.values[f.key] = f.options[0]![0];
          d.setValue(this.values[f.key] as string).onChange(set);
          d.selectEl.dataset.field = f.key;
        });
      } else if (type === 'area' || type === 'lines') {
        row.setClass('gn-field-wide').addTextArea((t) => {
          t.setValue(value as string).onChange(set);
          t.inputEl.rows = 3;
          t.inputEl.dataset.field = f.key;
        });
      } else if (type === 'multi') {
        row.setClass('gn-field-wide');
        const box = row.controlEl.createDiv({ cls: 'gn-checks' });
        const chosen = value as string[];
        if (!f.options?.length) box.createSpan({ text: 'Nenhuma atividade disponível.', cls: 'gn-muted' });
        for (const [k, label] of f.options ?? []) {
          const l = box.createEl('label');
          const c = l.createEl('input', { type: 'checkbox' });
          c.checked = chosen.includes(k);
          c.dataset.value = k;
          l.appendText(` ${label}`);
          c.addEventListener('change', () => {
            this.values[f.key] = c.checked
              ? [...(this.values[f.key] as string[]), k]
              : (this.values[f.key] as string[]).filter((x) => x !== k);
          });
        }
      } else {
        row.addText((t) => {
          if (type === 'date') t.inputEl.type = 'date';
          t.setValue(value as string).onChange(set);
          t.inputEl.dataset.field = f.key;
        });
      }
    }
    const error = this.contentEl.createDiv({ cls: 'gn-error' });
    error.setAttribute('role', 'alert');
    new Setting(this.contentEl)
      .addButton((b) => b.setButtonText('Cancelar').onClick(() => this.close()))
      .addButton((b) =>
        b
          .setButtonText('Salvar')
          .setCta()
          .onClick(async () => {
            b.setDisabled(true);
            const out: Values = {};
            for (const f of this.fields) {
              const v = this.values[f.key]!;
              out[f.key] = f.type === 'lines' ? (v as string).split('\n').map((x) => x.trim()).filter(Boolean) : v;
            }
            try {
              await this.submit(out);
              this.close();
            } catch (e) {
              const conflict = e instanceof NexusError && e.code === 'CONFLITO';
              error.setText(
                conflict
                  ? 'A nota mudou enquanto você editava. Copie o que precisar, feche e abra de novo para recarregar.'
                  : (e as Error).message,
              );
              b.setDisabled(false);
            }
          }),
      );
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** Escolha de uma nota do cofre para associar a um projeto. */
export class NoteModal extends FuzzySuggestModal<TFile> {
  private choose: (file: TFile) => void;

  constructor(app: App, choose: (file: TFile) => void) {
    super(app);
    this.choose = choose;
    this.setPlaceholder('Nota a associar');
  }

  getItems(): TFile[] {
    return this.app.vault.getMarkdownFiles();
  }

  getItemText(file: TFile): string {
    return file.path;
  }

  onChooseItem(file: TFile): void {
    this.choose(file);
  }
}
