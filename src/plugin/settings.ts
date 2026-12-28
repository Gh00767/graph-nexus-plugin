import { PluginSettingTab, Setting, type App } from 'obsidian';
import { DEFAULT_CONFIG, cleanPath, type AgentAccess } from '../core/scope.ts';
import { language, languageChoice, setLanguage, translate, type LanguageChoice } from './i18n.ts';
import { agentSettings } from './agent-settings.ts';
import type NexusPlugin from './main.ts';
import { uiState, type UiState } from './ui/types.ts';

export class NexusSettings extends PluginSettingTab {
  plugin: NexusPlugin;

  constructor(app: App, plugin: NexusPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl: el, plugin } = this;
    el.empty();
    const state = uiState(plugin.config.ui);
    const group = (name: string) => new Setting(el).setName(name).setHeading();
    const ui = (patch: Partial<UiState>) => plugin.applyUi(patch);
    const save = () => void plugin.saveData(plugin.config);
    const toggle = (name: string, desc: string, value: boolean, set: (v: boolean) => void) =>
      new Setting(el).setName(name).setDesc(desc).addToggle((t) => t.setValue(value).onChange(set));
    const choice = (name: string, desc: string, options: Record<string, string>, value: string, set: (v: string) => void) =>
      new Setting(el).setName(name).setDesc(desc).addDropdown((d) => d.addOptions(options).setValue(value).onChange(set));

    choice(language() === 'pt' ? 'Idioma' : 'Language', language() === 'pt' ? 'Nomes de comandos mudam ao recarregar o plugin.' : 'Command names change after reloading the plugin.', { auto: 'Auto', pt: 'Português', en: 'English' }, languageChoice(), (v) => { setLanguage(v as LanguageChoice); this.display(); });
    group('Aparência');
    choice('Densidade', 'Espaçamento de cartões e listas.', { confortavel: 'Confortável', compacta: 'Compacta' }, state.density, (v) => ui({ density: v as UiState['density'] }));
    choice('Cor de destaque', 'Do tema do Obsidian ou o verde-azulado do Nexus.', { tema: 'Do tema', nexus: 'Verde-azulado' }, state.accent, (v) => ui({ accent: v as UiState['accent'] }));
    toggle('Animações', 'A preferência do sistema por movimento reduzido sempre vale.', state.animations, (v) => ui({ animations: v }));

    group('Organização');
    toggle('Painel de detalhes ao selecionar', 'Desligado: abre o formulário completo.', state.inspector, (v) => ui({ inspector: v }));
    toggle('Navegação recolhida', 'Mostra só os ícones.', state.rail, (v) => ui({ rail: v }));
    choice('Visão inicial das atividades', '', { lista: 'Lista', kanban: 'Kanban', projeto: 'Por projeto', prioridade: 'Por prioridade' }, state.view, (v) => ui({ view: v as UiState['view'] }));

    group('Projetos');
    new Setting(el)
      .setName('Pasta base')
      .setDesc('Onde projetos e atividades novos são criados.')
      .addText((t) =>
        t.setValue(plugin.config.base).onChange((v) => {
          plugin.config.base = cleanPath(v) || DEFAULT_CONFIG.base;
          save();
        }),
      );
    for (const [key, name, desc] of [
      ['folders', 'Pastas acompanhadas', 'Uma por linha, além da pasta base.'],
      ['notes', 'Notas acompanhadas', 'Caminho completo, uma por linha.'],
    ] as const) {
      new Setting(el).setName(name).setDesc(desc).addTextArea((t) => {
        t.setValue(plugin.config[key].join('\n')).onChange((v) => {
          plugin.config[key] = v.split('\n').map(cleanPath).filter(Boolean);
          save();
        });
        t.inputEl.rows = 4;
      });
    }

    group('Agentes');
    new Setting(el).setName('Seu nome nos registros').addText((t) =>
      t.setValue(plugin.config.userName).onChange((v) => {
        plugin.config.userName = v.trim() || DEFAULT_CONFIG.userName;
        save();
      }),
    );

    group('Permissões');
    choice('Acesso de agentes de IA (MCP)', 'Vale para o adaptador local do Graph Nexus. Não limita um agente que já tenha acesso próprio aos arquivos.', { off: 'Desligado', read: 'Somente leitura', write: 'Leitura e escrita' }, plugin.config.agentAccess, (v) => {
      plugin.config.agentAccess = v as AgentAccess;
      void plugin.saveAgents();
    });
    toggle('Agentes só propõem mudanças de planejamento', 'Título, prioridade, dependências e resultado esperado passam a exigir sua aprovação.', plugin.config.agentesSoPropoem, (v) => {
      plugin.config.agentesSoPropoem = v;
      void plugin.saveAgents();
    });

    group('Agentes com credencial');
    agentSettings(el.createDiv(), plugin, () => this.display());

    group('Contexto');
    choice('Nível padrão', '', { minimo: 'Essencial', normal: 'Operacional', completo: 'Completo' }, state.ctxLevel, (v) => ui({ ctxLevel: v as UiState['ctxLevel'] }));
    choice('Formato padrão', '', { markdown: 'Markdown', json: 'JSON' }, state.ctxFormat, (v) => ui({ ctxFormat: v as UiState['ctxFormat'] }));

    group('Histórico, desempenho e integrações');
    new Setting(el).setName('Histórico').setDesc('Uma nota por projeto e mês, em Historico/. Apague ou mova notas antigas quando quiser.');
    new Setting(el).setName('Desempenho').setDesc('Notas inalteradas ficam em cache; a tela só se atualiza quando algo muda e está visível.');
    new Setting(el).setName('Graph Connect').setDesc('Detectado automaticamente e usado somente para leitura. Nada a configurar.');
    translate(el);
  }

  hide(): void {
    this.plugin.newToken = null;
    this.plugin.refresh();
  }
}
