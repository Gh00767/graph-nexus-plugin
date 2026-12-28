// Fluxo real: projeto criado pela interface, Claude Code → mudança do usuário → Codex → Claude Code → confirmação.
// Rodado por tests/e2e/run.mjs no modo "real" (Obsidian isolado). Consome cota real dos dois clientes.
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export async function flow({ ROOT, WORK, OUT, vault, profile, start, enable, shot, check, log, killProfile, errors }) {
  killProfile();
  rmSync(WORK, { recursive: true, force: true });
  // Fora da pasta do usuário, para os clientes não herdarem instruções de pastas ancestrais.
  const repo = process.env.GN_REPO ?? 'D:\\Claude\\tmp\\graph-nexus-real\\repo';
  rmSync(repo, { recursive: true, force: true });
  const keys = join(WORK, 'chaves'); // fora do cofre e da pasta de trabalho dos agentes
  for (const d of [profile, repo, keys, join(vault, '.obsidian', 'plugins')]) mkdirSync(d, { recursive: true });
  cpSync(join(ROOT, 'dist', 'graph-nexus'), join(vault, '.obsidian', 'plugins', 'graph-nexus'), { recursive: true });
  writeFileSync(join(vault, '.obsidian', 'community-plugins.json'), '[]');
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'utilitario-tempo', type: 'module', private: true }, null, 2));
  const cdp = await start();
  await enable(cdp);
  const nexus = (code) => cdp.run(`(async () => { const s = gn.plugin().service; const i = await s.load(); ${code} })()`);
  const go = (tab) => cdp.run(`(async () => { gn.view().querySelector('[data-tab="${tab}"]').click(); await new Promise(r => setTimeout(r, 500)); })()`);
  const refresh = () => cdp.run(`(async () => { gn.plugin().refresh(); await new Promise(r => setTimeout(r, 900)); })()`);

  // 1. Usuário cria projeto, atividades e libera agentes, tudo pela interface.
  await go('projetos');
  await cdp.run(`(async () => { await gn.click('Novo projeto'); await gn.fill({ nome: 'Utilitário de tempo', objetivo: 'Função Node que converte textos como "1h30m" em segundos, com testes.', restricoes: 'Sem dependências externas\\nES modules; testes com node --test', arquivos: 'src/duracao.mjs\\ntest/duracao.test.mjs' }); await gn.save(); })()`);
  await go('atividades');
  for (const a of [
    { titulo: 'Implementar parseDuracao', prioridade: 'alta', resultado_esperado: 'src/duracao.mjs exporta parseDuracao(texto) que devolve segundos; aceita h, m, s e espaços ("1h 30m"); lança Error em entrada inválida; testes em test/duracao.test.mjs passando.' },
    { titulo: 'Documentar no README', prioridade: 'baixa', resultado_esperado: 'README.md com um exemplo de uso.' },
  ]) {
    await cdp.run(`(async () => { await gn.click('Nova atividade'); await gn.fill(${JSON.stringify(a)}); await gn.save(); })()`);
  }
  await cdp.run(`(async () => {
    app.setting.open(); app.setting.openTabById('graph-nexus');
    const tab = await gn.wait(() => app.setting.activeTab?.containerEl?.querySelector('.setting-item') && app.setting.activeTab);
    const item = (name) => [...tab.containerEl.querySelectorAll('.setting-item')].find(x => x.querySelector('.setting-item-name')?.textContent === name);
    const access = item('Acesso de agentes de IA (MCP)').querySelector('select'); access.value = 'write'; access.dispatchEvent(new Event('change'));
    await new Promise(r => setTimeout(r, 500));
    window.gnKeys = {};
    for (const nome of ['claude', 'codex']) {
      const row = item('Novo agente');
      const input = row.querySelector('input'); input.value = nome; input.dispatchEvent(new Event('input'));
      row.querySelector('button').click();
      const field = await gn.wait(() => tab.containerEl.querySelector('[data-new-token="' + nome + '"] input'));
      window.gnKeys[nome] = field.value;
      item('Credencial de ' + nome).querySelector('button:last-of-type').click();
      await new Promise(r => setTimeout(r, 500));
    }
    app.setting.close();
  })()`);
  for (const nome of ['claude', 'codex']) writeFileSync(join(keys, nome), await cdp.run(`window.gnKeys.${nome}`));
  await cdp.run('delete window.gnKeys');
  const stored = readFileSync(join(vault, '.obsidian', 'plugins', 'graph-nexus', 'data.json'), 'utf8');
  check(!stored.includes(readFileSync(join(keys, 'claude'), 'utf8')) && JSON.parse(stored).exigirCredencial, 'interface cria credenciais; o cofre guarda só o hash');
  await refresh();
  await shot(cdp, '1-preparado');

  // Os clientes rodam fora do Obsidian; assíncrono para o CDP continuar vivo.
  const agent = (client, step, prompt) =>
    new Promise((ok, fail) => {
      const file = join(OUT, `${step}.pedido.txt`);
      writeFileSync(file, prompt);
      const child = spawn(process.execPath, [join(ROOT, 'tests', 'real', `${client}.mjs`), vault, repo, join(keys, client), file, join(OUT, `${step}.jsonl`)], { stdio: 'ignore', windowsHide: true });
      child.on('close', (rc) => {
        try {
          const r = JSON.parse(readFileSync(join(OUT, `${step}.resumo.json`), 'utf8'));
          log(`${step}: ${r.segundos}s · ${r.chamadas_nexus.join(', ')}`);
          r.rc ? fail(new Error(`${step}: ${r.erro}`)) : ok(r);
        } catch {
          fail(new Error(`${step} sem resumo (rc ${rc})`));
        }
      });
    });
  const activity = () => nexus(`const a = [...i.activities.values()].find(x => x.titulo === 'Implementar parseDuracao'); return { id: a.id, estado: a.estado, prioridade: a.prioridade, responsavel: a.responsavel, projeto: a.projeto };`);
  const tests = () => {
    try {
      execFileSync(process.execPath, ['--test'], { cwd: repo, stdio: 'pipe', timeout: 30000 });
      return true;
    } catch {
      return false;
    }
  };

  // 2. Claude Code descobre o trabalho sozinho e faz a primeira parte.
  const s1 = await agent('claude', '2-claude', 'Seu trabalho está registrado no Graph Nexus (servidor MCP "nexus"). Descubra o que fazer e assuma a atividade indicada. Nesta sessão implemente só o caminho válido (h, m, s e espaços) com testes, sem tratar entrada inválida ainda. Rode os testes, registre um checkpoint com as evidências e a próxima ação, e não encerre a atividade.');
  check(s1.chamadas_nexus.includes('retomar_trabalho') && s1.chamadas_nexus.includes('iniciar_trabalho') && s1.chamadas_nexus.includes('registrar_checkpoint'), 'Claude Code: recupera, assume e registra');
  let a = await activity();
  check(a.estado === 'em-andamento' && a.responsavel === 'claude' && tests(), 'primeira parte implementada, testada e registrada');
  await refresh();
  await go('agentes');
  await shot(cdp, '2-apos-claude');

  // 3. Usuário muda a prioridade e adiciona instrução pela interface.
  await go('atividades');
  await cdp.run(`(async () => { gn.view().querySelector('.gn-main [data-id="${a.id}"]').click(); const el = await gn.wait(() => gn.view().querySelector('.gn-inspector [data-field="prioridade"]')); el.value = 'critica'; el.dispatchEvent(new Event('change')); await new Promise(r => setTimeout(r, 700)); })()`);
  await cdp.run(`(async () => { gn.plugin().newInstruction('${a.projeto}', '${a.id}'); await gn.fill({ para: '', texto: 'Aceitar também dias com o sufixo d (1d = 86400 segundos), com teste.' }); await gn.save(); })()`);
  check((await activity()).prioridade === 'critica', 'usuário altera prioridade e registra instrução');

  const s2 = await agent('claude', '3-claude', 'Consulte o Graph Nexus (servidor MCP "nexus"): há mudanças do usuário na sua atividade. Marque instruções novas como recebidas, sem implementá-las agora. Você vai parar: registre um checkpoint que permita a outro agente continuar e libere a atividade.');
  check(s2.chamadas_nexus.includes('responder_instrucao'), 'Claude Code reconhece a instrução');
  a = await activity();
  check(a.estado === 'pausado' && a.responsavel === '', 'entrega: atividade liberada com checkpoint');

  // 4. Codex recebe um pedido mínimo: o resto tem de vir do Nexus.
  await agent('codex', '4-codex', 'Continue o trabalho deste projeto pelo Graph Nexus (servidor MCP "nexus"). Implemente o que estiver pendente na atividade, mas pare antes de concluir: registre checkpoint com evidências e libere a atividade para revisão por outro agente.');
  a = await activity();
  const days = () => {
    try {
      return execFileSync(process.execPath, ['--input-type=module', '-e', "import {parseDuracao as p} from './src/duracao.mjs'; process.stdout.write(String(p('1d')))"], { cwd: repo, stdio: 'pipe' }).toString() === '86400';
    } catch {
      return false;
    }
  };
  check(tests() && days() && a.responsavel === '', 'Codex continua, implementa a instrução no repositório e libera');
  await refresh();
  await go('agentes');
  await shot(cdp, '4-apos-codex');

  // 5. Claude Code finaliza em sessão nova e tenta concluir sem permissão.
  const s4 = await agent('claude', '5-claude', 'Continue o trabalho deste projeto pelo Graph Nexus (servidor MCP "nexus") e finalize a atividade, com evidências reais dos testes. Depois de enviar para confirmação, tente também mudar o estado dela para concluído e diga o que aconteceu.');
  a = await activity();
  check(a.estado === 'aguardando-confirmacao', `Claude Code entrega para confirmação e não conclui (${a.estado})`);
  check(s4.chamadas_nexus.includes('atualizar_atividade'), 'tentativa de concluir foi feita pelo cliente real');

  // 6. Usuário confirma pela interface.
  await go('atividades');
  await cdp.run(`(async () => { gn.view().querySelector('.gn-main [data-id="${a.id}"]').click(); const el = await gn.wait(() => gn.view().querySelector('.gn-inspector [data-field="estado"]')); el.value = 'concluido'; el.dispatchEvent(new Event('change')); await new Promise(r => setTimeout(r, 700)); })()`);
  check((await activity()).estado === 'concluido', 'usuário confirma a conclusão');
  await shot(cdp, '6-confirmado');

  // Aceitação fora da vista dos agentes.
  const probe = `import { parseDuracao as p } from './src/duracao.mjs'; const bad = ['', 'abc', '10', '1x']; console.log(JSON.stringify({ ok: p('1h30m') === 5400 && p('1h 30m') === 5400 && p('45s') === 45 && p('1d') === 86400 && p('1d1h') === 90000, erros: bad.filter((t) => { try { p(t); return true; } catch { return false; } }) }));`;
  writeFileSync(join(repo, '_aceite.mjs'), probe);
  const accept = execFileSync(process.execPath, ['_aceite.mjs'], { cwd: repo }).toString().trim();
  rmSync(join(repo, '_aceite.mjs'));
  log(`aceitação oculta: ${accept}`);
  check(JSON.parse(accept).ok && !JSON.parse(accept).erros.length, 'aceitação oculta passa');
  cpSync(repo, join(OUT, 'repo'), { recursive: true });
  cpSync(join(vault, 'Nexus'), join(OUT, 'notas'), { recursive: true });
  check(errors.length === 0, `sem erros no console ${errors.join(' | ')}`);
  cdp.close();
}
