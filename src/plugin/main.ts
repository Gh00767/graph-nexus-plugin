import { Notice, Plugin, TFile, TFolder, addIcon, debounce } from 'obsidian';
import { DEFAULT_CONFIG, cleanPath, inScope, normalizeConfig, type Config } from '../core/scope.ts';
import { localDay } from '../core/rules.ts';
import type { Activity, Project, State } from '../core/schema.ts';
import { NexusService, type ActivityInput, type Actor, type Index, type ProjectInput } from '../core/service.ts';
import { CONNECT_VIEW, notePath } from '../interop/connect.ts';
import { language, startTranslation, tr } from './i18n.ts';
import { FormModal, NoteModal, priorityOptions, stateOptions, type Field } from './modals.ts';
import { ObsidianPort } from './obsidian-port.ts';
import { NexusSettings } from './settings.ts';
import { uiState, type UiState } from './ui/types.ts';
import { NexusView, VIEW_TYPE } from './view.ts';

// Emblema em pixel art: um nó central ligado a três.
const ICON = `<g fill="currentColor" shape-rendering="crispEdges"><path d="M38 38h24v24H38zM8 8h20v20H8zM72 14h20v20H72zM42 74h20v20H42z"/><path d="M28 24h10v10H28zM34 32h8v8h-8zM62 32h8v8h-8zM68 26h8v8h-8zM46 62h8v12h-8z" opacity=".55"/></g>`;

const accessOf = (c: Config) => JSON.stringify([c.agentAccess, c.exigirCredencial, c.agentesSoPropoem, c.agentes]);

export default class NexusPlugin extends Plugin {
  config: Config = DEFAULT_CONFIG;
  service!: NexusService;
  newToken: { chave: string; token: string } | null = null; // só em memória
  private knownAccess = '';

  async onload(): Promise<void> {
    this.config = normalizeConfig(await this.loadData());
    // Grava já na primeira carga: o adaptador MCP nega acesso sem data.json.
    await this.saveData(this.config);
    this.knownAccess = accessOf(this.config);
    this.service = new NexusService(new ObsidianPort(this.app, () => this.config), () => this.config);
    addIcon('graph-nexus', ICON);
    this.register(startTranslation());
    this.registerView(VIEW_TYPE, (leaf) => new NexusView(leaf, this));
    this.addRibbonIcon('graph-nexus', tr('Abrir Graph Nexus'), () => void this.activate());
    this.addSettingTab(new NexusSettings(this.app, this));

    this.addCommand({ id: 'abrir', name: tr('Abrir painel'), callback: () => void this.activate() });
    this.addCommand({ id: 'novo-projeto', name: tr('Novo projeto'), callback: () => this.editProject() });
    this.addCommand({
      id: 'nova-atividade',
      name: tr('Nova atividade'),
      callback: () => void this.service.load().then((i) => this.editActivity(i)),
    });
    this.addCommand({
      id: 'acompanhar-nota',
      name: tr('Acompanhar a nota atual como projeto'),
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== 'md') return false;
        if (!checking) void this.follow(file);
        return true;
      },
    });
    this.registerEvent(
      this.app.workspace.on('file-menu', (menu, file) => {
        if (file instanceof TFolder && !file.isRoot()) {
          menu.addItem((i) =>
            i.setTitle(tr('Acompanhar pasta no Nexus')).setIcon('graph-nexus').onClick(() => void this.followFolder(file.path)),
          );
        } else if (file instanceof TFile && file.extension === 'md') {
          menu.addItem((i) => i.setTitle(tr('Acompanhar nota como projeto')).setIcon('graph-nexus').onClick(() => void this.follow(file)));
        }
      }),
    );

    const refresh = debounce(() => this.refresh(), 250, true);
    const touched = (path: string) => {
      if (inScope(path, this.config)) refresh();
    };
    this.app.workspace.onLayoutReady(() => {
      this.registerEvent(this.app.vault.on('create', (f) => touched(f.path)));
      this.registerEvent(this.app.vault.on('modify', (f) => touched(f.path)));
      this.registerEvent(this.app.vault.on('delete', () => refresh()));
      // Notas e pastas acompanhadas continuam acompanhadas depois de renomeadas ou movidas.
      this.registerEvent(
        this.app.vault.on('rename', (f, old) => {
          const moved = (p: string) => (p === old ? f.path : p.startsWith(`${old}/`) ? f.path + p.slice(old.length) : p);
          const notes = this.config.notes.map(moved);
          const folders = this.config.folders.map(moved);
          const base = moved(this.config.base);
          if (JSON.stringify([notes, folders, base]) !== JSON.stringify([this.config.notes, this.config.folders, this.config.base])) {
            Object.assign(this.config, { notes, folders, base });
            void this.saveConfig();
          } else refresh();
          if (f instanceof TFile) window.setTimeout(() => void this.followRelated(old, f.path), 600);
        }),
      );
    });
  }

  async onExternalSettingsChange(): Promise<void> {
    this.config = normalizeConfig(await this.loadData());
    if (accessOf(this.config) !== this.knownAccess) {
      new Notice('Graph Nexus: as permissões de agentes foram alteradas fora das configurações. Confira.', 0);
      this.knownAccess = accessOf(this.config);
    }
    this.refresh();
  }

  async saveAgents(): Promise<void> {
    await this.saveConfig();
    this.knownAccess = accessOf(this.config);
  }

  async saveConfig(): Promise<void> {
    this.config = normalizeConfig(this.config);
    await this.saveData(this.config);
    this.refresh();
  }

  refresh(): void {
    for (const v of this.views()) void v.render();
  }

  async activate(): Promise<void> {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = workspace.getLeaf('tab');
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    await workspace.revealLeaf(leaf);
  }

  /** Preferências da interface: gravadas com atraso, sem redesenhar. */
  saveUi(state: UiState): void {
    this.config.ui = state as unknown as Record<string, unknown>;
    this.writeUi();
  }

  private writeUi = debounce(() => void this.saveData(this.config), 500, true);

  applyUi(patch: Partial<UiState>): void {
    const views = this.views();
    for (const v of views) v.change(patch);
    if (!views.length) this.saveUi({ ...uiState(this.config.ui), ...patch });
  }

  private views(): NexusView[] {
    return this.app.workspace.getLeavesOfType(VIEW_TYPE).flatMap((l) => (l.view instanceof NexusView ? [l.view] : []));
  }

  openSettings(): void {
    // API interna estável do Obsidian; sem ela o botão apenas não faz nada.
    const setting = (this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }).setting;
    setting?.open();
    setting?.openTabById(this.manifest.id);
  }

  /** Abre o mapa do Graph Connect pela visão que ele próprio registra. */
  async openConnect(): Promise<void> {
    try {
      const leaf = this.app.workspace.getLeaf('tab');
      await leaf.setViewState({ type: CONNECT_VIEW, active: true });
      await this.app.workspace.revealLeaf(leaf);
    } catch {
      new Notice('Não foi possível abrir o Graph Connect.');
    }
  }

  private async followRelated(old: string, path: string): Promise<void> {
    const index = await this.service.load();
    for (const p of index.projects.values()) {
      if (!p.notas_relacionadas.some((l) => notePath(l) === old)) continue;
      const notas = p.notas_relacionadas.map((l) => (notePath(l) === old ? `[[${path.replace(/\.md$/, '')}]]` : l));
      await this.service.updateProject(p.id, { notas_relacionadas: notas }, p.rev).catch(() => undefined);
    }
    this.refresh();
  }

  actor(): Actor {
    return { kind: 'user', name: this.config.userName };
  }

  private async done(message: string): Promise<void> {
    new Notice(message);
    this.refresh();
  }

  private async follow(file: TFile): Promise<void> {
    const added = !inScope(file.path, this.config);
    try {
      if (added) {
        this.config.notes.push(file.path);
        await this.saveConfig();
      }
      const index = await this.service.load();
      if ([...index.projects.values(), ...index.activities.values()].some((x) => x.path === file.path)) {
        await this.done('Esta nota já é acompanhada.');
      } else {
        await this.service.adoptNote(file.path, {});
        await this.done(`"${file.basename}" agora é um projeto.`);
      }
      await this.activate();
    } catch (e) {
      if (added) {
        this.config.notes = this.config.notes.filter((n) => n !== file.path);
        await this.saveConfig();
      }
      new Notice((e as Error).message);
    }
  }

  private async followFolder(path: string): Promise<void> {
    this.config.folders.push(cleanPath(path));
    await this.saveConfig();
    new Notice(`Pasta "${path}" acompanhada. Só notas com a propriedade "nexus" aparecem.`);
  }

  editProject(p?: Project): void {
    const fields: Field[] = [
      { key: 'nome', label: 'Nome' },
      { key: 'descricao', label: 'Descrição curta' },
      { key: 'objetivo', label: 'Objetivo', type: 'area' },
      { key: 'estado', label: 'Estado', type: 'select', options: stateOptions },
      { key: 'prioridade', label: 'Prioridade', type: 'select', options: priorityOptions },
      { key: 'proxima_acao', label: 'Próxima ação' },
      { key: 'responsavel', label: 'Responsável', help: 'Você, claude, codex…' },
      { key: 'icone', label: 'Ícone', help: 'Um emoji, opcional.' },
      { key: 'motivo_bloqueio', label: 'Motivo do bloqueio', help: 'Obrigatório se o estado for Bloqueado.' },
      { key: 'caminho', label: 'Pasta ou nota principal', help: 'Vazio = a própria nota do projeto.' },
      { key: 'restricoes', label: 'Restrições', type: 'lines', help: 'Uma por linha.' },
      { key: 'arquivos', label: 'Arquivos relevantes', type: 'lines', help: 'Um por linha.' },
      { key: 'referencias', label: 'Referências', type: 'lines', help: 'Uma por linha.' },
    ];
    new FormModal(this.app, p ? 'Editar projeto' : 'Novo projeto', fields, p ?? { estado: 'pendente', prioridade: 'media' }, async (v) => {
      const input = v as unknown as ProjectInput;
      if (p) await this.service.updateProject(p.id, input, p.rev);
      else await this.service.createProject(input);
      await this.done('Projeto salvo.');
    }).open();
  }

  editActivity(index: Index, a?: Activity, projectId = ''): void {
    const projects = [...index.projects.values()].sort((x, y) => Number(y.id === projectId) - Number(x.id === projectId));
    if (!projects.length) {
      new Notice('Crie um projeto primeiro.');
      return;
    }
    const others = [...index.activities.values()]
      .filter((x) => x.id !== a?.id)
      .map((x): [string, string] => [x.id, `${x.titulo} (${index.projects.get(x.projeto)?.nome ?? '?'})`]);
    const fields: Field[] = [
      ...(a ? [] : [{ key: 'projeto', label: 'Projeto', type: 'select', options: projects.map((p) => [p.id, p.nome]) } as Field]),
      { key: 'titulo', label: 'Título' },
      { key: 'estado', label: 'Estado', type: 'select', options: stateOptions },
      { key: 'prioridade', label: 'Prioridade', type: 'select', options: priorityOptions },
      { key: 'descricao', label: 'Descrição', type: 'area' },
      { key: 'resultado_esperado', label: 'Resultado esperado', type: 'area' },
      { key: 'responsavel', label: 'Responsável', help: 'Você, claude, codex…' },
      { key: 'proxima_acao', label: 'Próxima ação' },
      { key: 'para_dia', label: 'Dia planejado', type: 'date', help: `Hoje é ${localDay(new Date())}.` },
      { key: 'motivo_bloqueio', label: 'Motivo do bloqueio', help: 'Obrigatório se o estado for Bloqueado.' },
      { key: 'depende_de', label: 'Depende de', type: 'multi', options: others },
      { key: 'arquivos', label: 'Arquivos relevantes', type: 'lines' },
      { key: 'evidencias', label: 'Evidências', type: 'lines', help: 'Uma por linha.' },
    ];
    new FormModal(this.app, a ? 'Editar atividade' : 'Nova atividade', fields, a ?? { estado: 'pendente', prioridade: 'media' }, async (v) => {
      const input = v as unknown as ActivityInput;
      if (a) {
        // Dependências só são revalidadas quando mudam (uma nota removida não trava a edição).
        if (JSON.stringify(input.depende_de) === JSON.stringify(a.depende_de)) delete input.depende_de;
        await this.service.updateActivity(a.id, input, a.rev, this.actor());
      } else await this.service.createActivity(input, this.actor());
      await this.done('Atividade salva.');
    }).open();
  }

  newCheckpoint(index: Index, projectId: string, activityId?: string): void {
    const target = activityId ? index.activities.get(activityId)! : index.projects.get(projectId)!;
    const fields: Field[] = [
      { key: 'solicitado', label: 'O que foi solicitado', type: 'area' },
      { key: 'executado', label: 'O que foi executado', type: 'lines', help: 'Um item por linha.' },
      { key: 'evidencias', label: 'Evidências de validação', type: 'lines', help: 'Um item por linha.' },
      { key: 'pendencias', label: 'Pendências', type: 'lines', help: 'Um item por linha.' },
      { key: 'arquivos', label: 'Arquivos envolvidos', type: 'lines', help: 'Um por linha.' },
      { key: 'testes', label: 'Testes executados', type: 'lines', help: 'Um por linha.' },
      { key: 'limitacoes', label: 'Limitações que permanecem', type: 'lines', help: 'Um por linha.' },
      { key: 'estado', label: 'Estado depois disso', type: 'select', options: stateOptions },
      { key: 'proxima_acao', label: 'Próxima ação' },
      { key: 'motivo_bloqueio', label: 'Motivo do bloqueio' },
    ];
    new FormModal(this.app, 'Registrar checkpoint', fields, { estado: target.estado, proxima_acao: target.proxima_acao }, async (v) => {
      const r = await this.service.createCheckpoint(
        {
          projeto: projectId,
          atividade: activityId,
          estado: v.estado as State,
          solicitado: v.solicitado as string,
          executado: v.executado as string[],
          evidencias: v.evidencias as string[],
          pendencias: v.pendencias as string[],
          arquivos: v.arquivos as string[],
          testes: v.testes as string[],
          limitacoes: v.limitacoes as string[],
          proxima_acao: v.proxima_acao as string,
          motivo_bloqueio: v.motivo_bloqueio as string,
        },
        this.actor(),
        { revisao_esperada: target.rev },
      );
      await this.done(r.erro ? `Checkpoint salvo, mas o item não foi atualizado: ${r.erro}` : 'Checkpoint registrado.');
    }).open();
  }

  newDecision(projectId: string): void {
    const fields: Field[] = [
      { key: 'titulo', label: 'Título' },
      { key: 'decisao', label: 'Decisão', type: 'area' },
      { key: 'motivo', label: 'Motivo', type: 'area' },
    ];
    new FormModal(this.app, 'Registrar decisão', fields, {}, async (v) => {
      await this.service.createDecision(
        { projeto: projectId, titulo: v.titulo as string, decisao: v.decisao as string, motivo: v.motivo as string },
        this.actor(),
      );
      await this.done('Decisão registrada.');
    }).open();
  }

  showContext(_index: Index, projectId: string, activityId = ''): void {
    void this.activate().then(() => this.applyUi({ section: 'contexto', ctxProject: projectId, ctxActivity: activityId }));
  }

  newInstruction(projectId: string, activityId = ''): void {
    const fields: Field[] = [
      { key: 'tipo', label: 'Tipo', type: 'select', options: [['instrucao', 'Instrução'], ['pausa', 'Pedido de pausa'], ['checkpoint', 'Pedido de checkpoint']] },
      { key: 'para', label: 'Para qual agente', type: 'select', options: [['', 'Qualquer agente'], ...(this.config.agentes.length ? this.config.agentes.filter((a) => a.ativo).map((a): [string, string] => [a.chave, a.nome]) : ([['claude', 'Claude'], ['codex', 'Codex']] as [string, string][]))] },
      { key: 'texto', label: 'Texto', type: 'area', help: 'Fica registrada. O agente só recebe quando consultar.' },
    ];
    new FormModal(this.app, 'Nova instrução', fields, { tipo: 'instrucao' }, async (v) => {
      await this.service.createInstruction(
        { projeto: projectId, atividade: activityId, tipo: v.tipo as 'instrucao', para: v.para as string, texto: v.texto as string },
        this.actor(),
      );
      await this.done('Instrução registrada.');
    }).open();
  }

  askBlockReason(title: string, apply: (motivo: string) => unknown): void {
    new FormModal(this.app, `Bloquear: ${title}`, [{ key: 'motivo', label: 'Motivo do bloqueio', type: 'area' }], {}, async (v) => {
      const motivo = (v.motivo as string).trim();
      if (!motivo) throw new Error('Escreva o motivo.');
      await apply(motivo);
    }).open();
  }

  archiveProject(p: Project): void {
    const run = async () => {
      await this.service.updateProject(p.id, { arquivado: !p.arquivado }, p.rev);
      await this.done(p.arquivado ? 'Projeto desarquivado.' : 'Projeto arquivado.');
    };
    if (p.arquivado) return void run().catch((e: Error) => new Notice(e.message));
    new FormModal(this.app, `Arquivar "${p.nome}"? As notas continuam no cofre.`, [], {}, run).open();
  }

  associateNote(p: Project): void {
    new NoteModal(this.app, (file) => {
      const link = `[[${file.path.replace(/\.md$/, '')}]]`;
      if (p.notas_relacionadas.includes(link)) return;
      void this.service
        .updateProject(p.id, { notas_relacionadas: [...p.notas_relacionadas, link] }, p.rev)
        .then(() => this.done('Nota associada.'))
        .catch((e: Error) => new Notice(e.message));
    }).open();
  }

  unlinkNote(p: Project, link: string): void {
    void this.service
      .updateProject(p.id, { notas_relacionadas: p.notas_relacionadas.filter((l) => l !== link) }, p.rev)
      .then(() => this.done('Associação removida. A nota não foi alterada.'))
      .catch((e: Error) => new Notice(e.message));
  }
}
