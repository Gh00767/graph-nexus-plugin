// Casca da interface: cabeçalho, navegação, área central, inspetor e renderização seletiva.
import { ItemView, Menu, Notice, debounce, setIcon, setTooltip, type WorkspaceLeaf } from 'obsidian';
import { agentViews, type Presence } from '../core/agents.ts';
import { localDay } from '../core/rules.ts';
import type { Index } from '../core/service.ts';
import { CONNECT_ID, connectStatus, notePath } from '../interop/connect.ts';
import type { ConnectStatus } from '../interop/contract.ts';
import type NexusPlugin from './main.ts';
import { activities } from './ui/activities.ts';
import { agents } from './ui/agents.ts';
import { button } from './ui/components.ts';
import { contextView } from './ui/context-view.ts';
import { history } from './ui/history.ts';
import { inspector } from './ui/inspector.ts';
import { overview } from './ui/overview.ts';
import { projects } from './ui/projects.ts';
import { uiState, type SectionId, type Ui, type UiState } from './ui/types.ts';

export const VIEW_TYPE = 'graph-nexus-view';

const SECTIONS: [SectionId, string, string, (ui: Ui, root: HTMLElement) => void][] = [
  ['visao', 'Visão geral', 'layout-dashboard', overview],
  ['projetos', 'Projetos', 'folder', projects],
  ['atividades', 'Atividades', 'list-checks', activities],
  ['agentes', 'Agentes', 'bot', agents],
  ['contexto', 'Contexto', 'clipboard-list', contextView],
  ['historico', 'Histórico', 'history', history],
];

export class NexusView extends ItemView {
  private plugin: NexusPlugin;
  private state: UiState;
  private search = '';
  private inspected = '';
  private seq = 0;
  private busy = false; // arrastando
  private signature = '';
  private forced = false; // pedido de redesenho ainda não atendido
  private shownSection = '';
  private shownInspector = '';
  private seen = new Set<string>();
  private main!: HTMLElement;
  private side!: HTMLElement;
  private nav!: HTMLElement;
  private indicator!: HTMLElement;
  private warnings!: HTMLElement;

  constructor(leaf: WorkspaceLeaf, plugin: NexusPlugin) {
    super(leaf);
    this.plugin = plugin;
    this.state = uiState(plugin.config.ui);
  }

  getViewType(): string {
    return VIEW_TYPE;
  }

  getDisplayText(): string {
    return 'Graph Nexus';
  }

  getIcon(): string {
    return 'graph-nexus';
  }

  async onOpen(): Promise<void> {
    this.build();
    await this.render(true);
    // Só enquanto visível: sinais de operação e presença vencem com o tempo.
    this.registerInterval(window.setInterval(() => this.containerEl.isShown() && void this.render(), 20_000));
    // O evento de aba chega antes de ela ficar visível; o tamanho do contêiner muda quando aparece.
    let shown = this.containerEl.isShown();
    // Só na passagem de escondida para visível: arrastar o divisor não relê nada.
    const seen = new ResizeObserver(() => {
      const now = this.containerEl.isShown();
      if (now && !shown) void this.render();
      shown = now;
    });
    seen.observe(this.containerEl);
    this.register(() => seen.disconnect());
  }

  private build(): void {
    const root = this.contentEl;
    root.empty();
    root.addClass('gn');
    root.tabIndex = -1;

    const head = root.createDiv({ cls: 'gn-head' });
    setIcon(head.createSpan({ cls: 'gn-logo' }), 'graph-nexus');
    head.createSpan({ cls: 'gn-title', text: 'Graph Nexus' });
    head.createSpan({ cls: 'gn-muted gn-vault', text: this.app.vault.getName() });
    const search = head.createEl('input', { type: 'search', cls: 'gn-search', placeholder: 'Buscar ( / )' });
    search.setAttribute('aria-label', 'Busca global');
    const apply = debounce(() => {
      this.search = search.value.trim();
      void this.render(true);
    }, 120, true);
    search.addEventListener('input', apply);
    this.indicator = head.createEl('button', { cls: 'gn-btn gn-indicator' });
    this.indicator.addEventListener('click', () => this.change({ section: 'agentes' }));
    button(head, 'settings', 'Configurações', () => this.plugin.openSettings(), { iconOnly: true });
    button(head, 'plus', 'Criar', (e) => this.createMenu(e), { cls: 'gn-primary gn-create' });

    this.warnings = root.createDiv();
    const body = root.createDiv({ cls: 'gn-body' });
    this.nav = body.createDiv({ cls: 'gn-tabs' });
    this.nav.setAttribute('role', 'tablist');
    SECTIONS.forEach(([id, label, icon], i) => {
      const b = this.nav.createEl('button');
      setIcon(b.createSpan({ cls: 'gn-ico' }), icon);
      b.createSpan({ cls: 'gn-label', text: label });
      b.dataset.tab = id;
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-label', label);
      setTooltip(b, `${label} (Alt+${i + 1})`, { placement: 'right' });
      b.addEventListener('click', () => this.change({ section: id, ...(id === 'projetos' && this.state.section === 'projetos' ? { project: '' } : {}) }));
    });
    button(this.nav, 'panel-left', 'Recolher navegação', () => this.change({ rail: !this.state.rail }), { iconOnly: true, cls: 'gn-rail-toggle' });
    this.main = body.createDiv({ cls: 'gn-main' });
    this.side = body.createDiv({ cls: 'gn-inspector' });

    this.registerDomEvent(root, 'keydown', (e) => {
      const typing = (e.target as HTMLElement).matches('input, textarea, select');
      if (e.altKey && /^[1-6]$/.test(e.key)) this.change({ section: SECTIONS[Number(e.key) - 1]![0] });
      else if (e.key === '/' && !typing) search.focus();
      else if (e.key === 'n' && !typing && !e.ctrlKey && !e.metaKey) void this.plugin.service.load().then((i) => this.plugin.editActivity(i, undefined, this.state.project));
      else if (e.key === 'Escape' && this.inspected) this.inspect('');
      else return;
      e.preventDefault();
    });
    // Atualização adiada enquanto se digitava na área central ou no painel.
    this.registerDomEvent(root, 'focusout', () => window.setTimeout(() => void this.render(), 0));
  }

  private createMenu(e: MouseEvent): void {
    const menu = new Menu();
    const p = this.state.project;
    menu.addItem((i) => i.setTitle('Novo projeto').setIcon('folder-plus').onClick(() => this.plugin.editProject()));
    menu.addItem((i) => i.setTitle('Nova atividade').setIcon('plus').onClick(() => void this.plugin.service.load().then((x) => this.plugin.editActivity(x, undefined, p))));
    menu.addItem((i) =>
      i.setTitle('Nova instrução').setIcon('send').onClick(() =>
        void this.plugin.service.load().then((x) => {
          const id = x.projects.has(p) ? p : [...x.projects.keys()][0];
          if (id) this.plugin.newInstruction(id);
          else new Notice('Crie um projeto primeiro.');
        }),
      ),
    );
    menu.showAtMouseEvent(e);
  }

  change(patch: Partial<UiState>): void {
    Object.assign(this.state, patch);
    this.plugin.saveUi({ ...this.state });
    void this.render(true);
  }

  inspect(id: string): void {
    this.inspected = id;
    void this.render(true);
  }

  private async readPresences(): Promise<Presence[]> {
    const dir = `${this.app.vault.configDir}/plugins/graph-nexus/agentes`;
    const { adapter } = this.app.vault;
    if (!(await adapter.exists(dir))) return [];
    const out: Presence[] = [];
    for (const f of (await adapter.list(dir)).files.slice(-40)) {
      try {
        const p = JSON.parse(await adapter.read(f)) as Presence;
        if (typeof p.sessao === 'string' && typeof p.ultimo_contato === 'string') out.push(p);
      } catch {
        /* arquivo parcial: fica para a próxima leitura */
      }
    }
    return out;
  }

  private async readConnect(): Promise<ConnectStatus> {
    const { adapter, configDir } = this.app.vault;
    const read = async (p: string) => ((await adapter.exists(p)) ? adapter.read(p) : null);
    // O Obsidian grava community-plugins.json com atraso: o estado em memória é o atual.
    const enabled = (this.app as unknown as { plugins?: { enabledPlugins?: Set<string> } }).plugins?.enabledPlugins;
    const list = enabled ? JSON.stringify([...enabled]) : await read(`${configDir}/community-plugins.json`);
    return connectStatus(await read(`${configDir}/plugins/${CONNECT_ID}/manifest.json`), list);
  }

  async render(force = false): Promise<void> {
    if (!this.main) return;
    this.forced ||= force;
    // Aba escondida não lê nem redesenha; volta a atualizar ao aparecer.
    if (!force && !this.containerEl.isShown()) return;
    if (this.busy && !force) return;
    const seq = ++this.seq;
    const [index, presences, connect] = await Promise.all([this.plugin.service.load(), this.readPresences(), this.readConnect()]);
    if (seq !== this.seq) return; // uma atualização mais nova já começou
    const ui = this.ui(index, presences, connect);
    const now = new Date();
    const data = JSON.stringify([
      [...index.projects.values(), ...index.activities.values(), ...index.checkpoints, ...index.decisions, ...index.instructions, ...index.proposals].map((x) => x.rev),
      index.events.length,
      presences.map((p) => [p.sessao, p.ultimo_contato, p.atividade, p.encerrado_em]),
      connect,
      localDay(now),
      // Notas associadas não são dados do Nexus: entram pela data de modificação.
      [...index.projects.values()].flatMap((p) => p.notas_relacionadas.map((l) => this.app.metadataCache.getFirstLinkpathDest(notePath(l).replace(/\.md$/, ''), p.path)?.stat.mtime ?? 0)),
      Math.floor(now.getTime() / 60000 / 5),
      this.plugin.config,
    ]);
    const redo = this.forced;
    if (!redo && data === this.signature) return;
    // Não reconstrói debaixo de um campo em edição; o focusout tenta de novo.
    const active = document.activeElement as HTMLElement | null;
    if (!redo && active?.matches('input, textarea, select') && (this.main.contains(active) || this.side.contains(active))) return;
    this.forced = false;
    this.signature = data;
    this.paint(ui);
  }

  private ui(index: Index, presences: Presence[], connect: ConnectStatus): Ui {
    return {
      plugin: this.plugin,
      index,
      presences,
      connect,
      state: this.state,
      search: this.search,
      inspected: this.inspected,
      set: (patch) => this.change(patch),
      inspect: (id) => {
        if (this.state.inspector) this.inspect(id);
        else {
          const item = index.activities.get(id);
          if (item) this.plugin.editActivity(index, item);
          else if (index.projects.has(id)) this.change({ section: 'projetos', project: id });
        }
      },
      openNote: (path) => void this.openNote(path),
      fresh: (key) => {
        const k = `${this.state.section}:${this.state.project}:${key}`;
        if (this.seen.has(k)) return false;
        this.seen.add(k);
        return true;
      },
      dragging: (on) => {
        this.busy = on;
        if (!on) void this.render();
      },
      run: async (op, ok) => {
        try {
          await op();
          if (ok) new Notice(ok);
        } catch (e) {
          new Notice((e as Error).message, 8000);
        }
        this.plugin.refresh();
      },
    };
  }

  private paint(ui: Ui): void {
    const s = this.state;
    const root = this.contentEl;
    root.toggleClass('gn-compact', s.density === 'compacta');
    root.toggleClass('gn-noanim', !s.animations);
    root.toggleClass('gn-nexus', s.accent === 'nexus');
    root.toggleClass('gn-collapsed', s.rail);
    this.nav.querySelectorAll<HTMLElement>('[data-tab]').forEach((b) => {
      const on = b.dataset.tab === s.section;
      b.toggleClass('is-active', on);
      b.setAttribute('aria-selected', String(on));
    });
    const views = agentViews(ui.index, ui.presences, new Date(), this.plugin.config.agentes);
    const connected = views.filter((v) => v.conexao === 'conectado').length;
    this.indicator.empty();
    this.indicator.createSpan({ cls: `gn-dot ${connected ? 'is-on' : ''}` });
    this.indicator.createSpan({ cls: 'gn-label', text: connected ? `${connected} agente(s)` : 'Nenhum agente' });
    setTooltip(this.indicator, views.map((v) => `${v.nome}: ${v.conexao}`).join(' · '));

    this.warnings.empty();
    if (ui.index.warnings.length) {
      const d = this.warnings.createEl('details', { cls: 'gn-warnings' });
      d.createEl('summary', { text: `${ui.index.warnings.length} aviso(s) nos dados` });
      for (const w of ui.index.warnings) d.createDiv({ text: w });
    }

    const where = `${s.section}:${s.project}:${s.projectTab}:${s.view}`;
    const moved = where !== this.shownSection;
    this.shownSection = where;
    const scroll = moved ? 0 : this.main.scrollTop;
    this.main.empty();
    const page = this.main.createDiv({ cls: `gn-page gn-page-${s.section}${moved ? ' gn-enter' : ''}` });
    if (!ui.index.projects.size && s.section !== 'agentes') {
      const empty = page.createDiv({ cls: 'gn-empty' });
      empty.createDiv({ cls: 'gn-h', text: 'Nenhum projeto acompanhado ainda.' });
      empty.createDiv({ cls: 'gn-muted', text: 'Crie um projeto ou use o comando "Acompanhar a nota atual como projeto". Outras notas do cofre são ignoradas.' });
      button(empty, 'folder-plus', 'Novo projeto', () => this.plugin.editProject(), { cls: 'gn-primary' });
    } else SECTIONS.find(([id]) => id === s.section)![3](ui, page);
    this.main.scrollTop = scroll;

    const open = !!this.inspected;
    const same = this.inspected === this.shownInspector;
    this.shownInspector = this.inspected;
    const sideScroll = same ? this.side.scrollTop : 0;
    this.side.empty();
    this.side.toggleClass('is-open', open);
    if (open) {
      const panel = this.side.createDiv({ cls: `gn-panelbody${same ? '' : ' gn-enter'}` });
      inspector(ui, panel, this.inspected, () => this.inspect(''), () => void this.render(true));
      this.side.scrollTop = sideScroll;
    }
  }

  private async openNote(path: string): Promise<void> {
    const file = this.app.vault.getFileByPath(path);
    if (file) await this.app.workspace.getLeaf('tab').openFile(file);
    else new Notice('Nota não encontrada.');
  }
}
