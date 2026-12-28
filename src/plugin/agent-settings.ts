// Credenciais e permissões por agente. O token aparece uma única vez; no cofre fica só o SHA-256.
import { Notice, Setting } from 'obsidian';
import { PERMISSIONS, PERMISSION_LABEL, PRESETS, agentKey, newToken, sha256, type AgentRecord } from '../core/access.ts';
import type NexusPlugin from './main.ts';

const PRESET_LABEL = { leitura: 'Só leitura', executor: 'Executor (não conclui nem prioriza)', completo: 'Completo' };

export function agentSettings(el: HTMLElement, plugin: NexusPlugin, redraw: () => void): void {
  const cfg = () => plugin.config;
  const save = async () => {
    await plugin.saveAgents();
    redraw();
  };
  el.createDiv({
    cls: 'setting-item-description',
    text: 'Vale para as ferramentas MCP do Graph Nexus. Um agente com terminal no mesmo usuário do Windows ainda pode editar as notas e o data.json diretamente.',
  });

  let name = '';
  let preset: keyof typeof PRESETS = 'executor';
  let token = '';
  new Setting(el)
    .setName('Novo agente')
    .setDesc('Criar o primeiro agente passa a exigir credencial de todos os agentes.')
    .addText((t) => t.setPlaceholder('claude, codex…').onChange((v) => (name = v.trim())))
    .addDropdown((d) => d.addOptions(PRESET_LABEL).setValue(preset).onChange((v) => (preset = v as keyof typeof PRESETS)))
    .addButton((b) =>
      b.setButtonText('Criar credencial').onClick(async () => {
        const chave = agentKey(name);
        const taken = cfg().agentes.some((a) => a.chave.toLowerCase() === chave.toLowerCase());
        if (!name || taken || [cfg().userName.toLowerCase(), 'usuario'].includes(chave.toLowerCase())) {
          new Notice(name ? 'Esse nome já está em uso.' : 'Informe o nome do agente.');
          return;
        }
        token = newToken();
        const record: AgentRecord = { chave, nome: name, token_sha256: await sha256(token), permissoes: [...PRESETS[preset]], projetos: '*', ativo: true };
        if (!cfg().agentes.length) cfg().exigirCredencial = true;
        cfg().agentes.push(record);
        plugin.newToken = { chave, token };
        await save();
      }),
    );

  const fresh = plugin.newToken;
  if (fresh) {
    const s = new Setting(el)
      .setName(`Credencial de ${fresh.chave}`)
      .setDesc('Copie agora: não será mostrada de novo. Defina como variável de ambiente GRAPH_NEXUS_TOKEN do cliente; não grave em arquivo versionado.')
      .addText((t) => {
        t.setValue(fresh.token);
        t.inputEl.readOnly = true;
        t.inputEl.addClass('gn-token');
      })
      .addButton((b) => b.setButtonText('Copiar').onClick(() => void navigator.clipboard.writeText(fresh.token)))
      .addButton((b) =>
        b.setButtonText('Já guardei').onClick(() => {
          plugin.newToken = null;
          redraw();
        }),
      );
    s.settingEl.dataset.newToken = fresh.chave;
  }

  for (const a of cfg().agentes) {
    const box = el.createDiv({ cls: 'gn-agent-config' });
    box.dataset.agent = a.chave;
    new Setting(box)
      .setName(a.nome)
      .setDesc(a.ativo ? 'Credencial ativa' : 'Revogada')
      .addButton((b) =>
        b.setButtonText(a.ativo ? 'Revogar' : 'Remover').onClick(async () => {
          if (a.ativo) a.ativo = false;
          else cfg().agentes = cfg().agentes.filter((x) => x !== a);
          await save();
        }),
      );
    if (!a.ativo) continue;
    const perms = box.createDiv({ cls: 'gn-perms' });
    for (const p of PERMISSIONS) {
      const label = perms.createEl('label');
      const check = label.createEl('input', { type: 'checkbox' });
      check.checked = a.permissoes.includes(p);
      check.dataset.permission = p;
      label.createSpan({ text: PERMISSION_LABEL[p] });
      check.addEventListener('change', () => {
        a.permissoes = PERMISSIONS.filter((x) => (x === p ? check.checked : a.permissoes.includes(x)));
        void plugin.saveAgents();
      });
    }
    new Setting(box).setName('Projetos autorizados').addDropdown((d) =>
      d
        .addOptions({ '*': 'Todos', alguns: 'Só os marcados' })
        .setValue(a.projetos === '*' ? '*' : 'alguns')
        .onChange((v) => {
          a.projetos = v === '*' ? '*' : [];
          void save();
        }),
    );
    if (a.projetos !== '*') {
      const list = box.createDiv({ cls: 'gn-perms' });
      void plugin.service.load().then((index) => {
        for (const p of index.projects.values()) {
          const label = list.createEl('label');
          const check = label.createEl('input', { type: 'checkbox' });
          check.checked = (a.projetos as string[]).includes(p.id);
          check.dataset.project = p.id;
          label.createSpan({ text: p.nome });
          check.addEventListener('change', () => {
            const rest = (a.projetos as string[]).filter((id) => id !== p.id);
            a.projetos = check.checked ? [...rest, p.id] : rest;
            void plugin.saveAgents();
          });
        }
      });
    }
  }

  if (cfg().agentes.length || cfg().exigirCredencial) {
    new Setting(el)
      .setName('Exigir credencial')
      .setDesc('Desligado, clientes sem credencial voltam a usar o acesso geral acima.')
      .addToggle((t) =>
        t.setValue(cfg().exigirCredencial).onChange(async (v) => {
          cfg().exigirCredencial = v;
          await save();
        }),
      );
  }
}
