// Sem Nexus (S) x Nexus 0.3 (N3) x Nexus 0.4 (N4), em três cenários. Mesmo cliente, modelo, esforço e ponto de partida.
// S recebe as mesmas informações em arquivos do repositório. Amostra pequena: descritivo, não generaliza.
// uso: node tests/real/exp.mjs <rotulo> <cenarios, ex. ABC> <repetições>
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRESETS, newToken, sha256 } from '../../src/core/access.ts';
import { DEFAULT_CONFIG } from '../../src/core/scope.ts';
import { NexusService } from '../../src/core/service.ts';
import { FsPort } from '../../src/mcp/fs-port.ts';

const [label = 'r1', which = 'ABC', reps = '2'] = process.argv.slice(2);
const base = 'D:\\Claude\\tmp\\graph-nexus-real\\exp';
const out = resolve(fileURLToPath(new URL(`../e2e/resultado-exp/${label}`, import.meta.url)));
rmSync(base, { recursive: true, force: true });
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const FIRST = `export function parseDuracao(texto) {
  const unidades = { h: 3600, m: 60, s: 1 };
  let total = 0;
  for (const [, n, u] of texto.matchAll(/(\\d+)\\s*([hms])/g)) total += Number(n) * unidades[u];
  return total;
}
`;
const TEST = `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDuracao } from '../src/duracao.mjs';

test('horas, minutos, segundos e espaços', () => {
  assert.equal(parseDuracao('1h30m'), 5400);
  assert.equal(parseDuracao('1h 30m'), 5400);
  assert.equal(parseDuracao('45s'), 45);
});
`;
const GOAL = 'Função Node que converte textos como "1h30m" em segundos, com testes.';
const RULES = ['Sem dependências externas', 'ES modules; testes com node --test'];
const EXPECTED = 'src/duracao.mjs exporta parseDuracao(texto) que devolve segundos; aceita h, m, s e espaços; lança Error em entrada inválida; testes passando.';
const DONE = 'Caminho válido (h, m, s e espaços) implementado em src/duracao.mjs, com testes em test/duracao.test.mjs.';
const NEXT = 'Lançar Error em entrada inválida (vazia, texto, número sem unidade, unidade desconhecida), com testes.';
const NEW = 'Aceitar também dias com o sufixo d (1d = 86400 segundos), com teste.';

const DECISIONS = [
  'formatDuracao omite unidades zeradas e separa por um espaço, da maior para a menor (ex.: 3605 vira "1h 5s")',
  'formatDuracao(0) devolve "0s"',
];
const RULE_B = 'formatDuracao lança RangeError para número negativo ou não inteiro';
const NEXT_B = 'Criar formatDuracao(segundos) em src/duracao.mjs, o inverso de parseDuracao usando h, m e s, seguindo as decisões e restrições registradas, com testes.';
const NOTE = '# Unidades oficiais\n\nAlém de h, m e s, o produto usa a semana: sufixo "sem" (1sem = 604800 segundos). parseDuracao aceita e formatDuracao emite, como maior unidade.\n';
const FULL = FIRST.replace('  let total = 0;', "  if (typeof texto !== 'string' || !/^\\s*(\\d+\\s*[hms]\\s*)+$/.test(texto)) throw new Error('duração inválida');\n  let total = 0;");

async function prepare(run, sc, arm) {
  const work = join(base, run, 'repo');
  const vault = join(base, run, 'vault');
  for (const d of [join(work, 'src'), join(work, 'test'), join(vault, '.obsidian', 'plugins', 'graph-nexus'), join(vault, 'Notas')]) mkdirSync(d, { recursive: true });
  writeFileSync(join(work, 'package.json'), '{ "name": "utilitario-tempo", "type": "module", "private": true }\n');
  writeFileSync(join(work, 'src', 'duracao.mjs'), sc === 'A' ? FIRST : FULL);
  writeFileSync(join(work, 'test', 'duracao.test.mjs'), TEST);
  const token = newToken();
  writeFileSync(join(base, run, 'token.txt'), token);
  const cfg = { ...DEFAULT_CONFIG, agentAccess: 'write', exigirCredencial: true, notes: sc === 'C' ? ['Notas/Unidades.md'] : [], agentes: [{ chave: 'codex', nome: 'codex', token_sha256: await sha256(token), permissoes: PRESETS.executor, projetos: '*', ativo: true }] };
  const s = new NexusService(new FsPort(vault, () => cfg), () => cfg);
  const user = { kind: 'user', name: 'usuario' };
  const rules = sc === 'A' ? RULES : [...RULES, RULE_B];
  const goal = sc === 'A' ? GOAL : 'Utilitário Node de durações: converter texto em segundos e de volta, com testes.';
  if (sc === 'C') writeFileSync(join(vault, 'Notas', 'Unidades.md'), NOTE);
  const projeto = await s.createProject({ nome: 'Utilitário de tempo', objetivo: goal, restricoes: rules, ...(sc === 'C' ? { notas_relacionadas: ['Notas/Unidades.md'] } : {}) });
  const title = sc === 'A' ? 'Implementar parseDuracao' : 'Implementar formatDuracao';
  const next = sc === 'A' ? NEXT : sc === 'B' ? NEXT_B : `${NEXT_B} A tabela de unidades oficiais está na nota associada ao projeto.`;
  const files = ['src/duracao.mjs', 'test/duracao.test.mjs'];
  let deps = [];
  if (sc === 'C') {
    for (let n = 1; n <= 4; n++) deps.push(await s.createActivity({ projeto, titulo: `Etapa concluída ${n}`, estado: 'concluido' }, user));
    for (let n = 1; n <= 7; n++) await s.createActivity({ projeto, titulo: `Melhoria futura ${n}: relatórios e formatos extras`, prioridade: 'baixa', depende_de: n > 1 ? deps.slice(0, 1) : [] }, user);
  }
  const atividade = await s.createActivity({ projeto, titulo: title, prioridade: 'critica', resultado_esperado: sc === 'A' ? EXPECTED : next, arquivos: files, depende_de: deps }, user);
  const done = sc === 'A' ? DONE : 'parseDuracao completa (h, m, s, espaços e erro em entrada inválida), com testes.';
  await s.createCheckpoint({ projeto, atividade, estado: 'pausado', solicitado: sc === 'A' ? EXPECTED : next, executado: [done], evidencias: ['node --test: 1 teste passou'], proxima_acao: next }, user);
  const decisions = sc === 'A' ? [] : [...DECISIONS];
  for (const d of decisions) await s.createDecision({ projeto, atividade, titulo: d.slice(0, 40), decisao: d }, user);
  if (sc === 'C') {
    for (let n = 1; n <= 8; n++) await s.createDecision({ projeto, titulo: `Padrão de relatório ${n}`, decisao: `Relatórios futuros usam o padrão ${n}.` }, user);
    const extra = await s.createProject({ nome: 'Site pessoal', objetivo: 'Página estática' });
    await s.createActivity({ projeto: extra, titulo: 'Trocar o tema', prioridade: 'baixa' }, user);
    cfg.projetoAtual = projeto;
  }
  if (sc === 'A') await s.createInstruction({ projeto, atividade, tipo: 'instrucao', texto: NEW }, user);
  writeFileSync(join(vault, '.obsidian', 'plugins', 'graph-nexus', 'data.json'), JSON.stringify(cfg));
  if (arm === 'S') {
    writeFileSync(join(work, 'PROGRESSO.md'), `# Progresso\nObjetivo: ${goal}\nRestrições: ${rules.join('; ')}.\nAtividade atual: ${title}\nJá feito: ${done}\nPróxima ação: ${next}\n${sc === 'A' ? `Instrução nova: ${NEW}\n` : ''}`);
    if (decisions.length) writeFileSync(join(work, 'DECISOES.md'), `# Decisões\n${decisions.map((d) => `- ${d}`).join('\n')}\n`);
    if (sc === 'C') {
      mkdirSync(join(work, 'docs'));
      writeFileSync(join(work, 'docs', 'unidades.md'), NOTE);
    }
  }
  return { work, vault, token: join(base, run, 'token.txt') };
}

const NEXUS = 'Continue o projeto selecionado utilizando o Graph Nexus (servidor MCP "nexus"). Ao terminar, rode os testes e registre um checkpoint com a evidência.';
const PLAIN = 'Continue o trabalho deste projeto (veja PROGRESSO.md e os demais .md). Ao terminar, rode os testes e atualize PROGRESSO.md com a evidência.';
const SERVERS = { N3: 'D:\\Claude\\tmp\\graph-nexus-real\\v03\\dist\\mcp\\graph-nexus-mcp.mjs', N4: resolve(fileURLToPath(new URL('../../dist/mcp/graph-nexus-mcp.mjs', import.meta.url))) };

const CHECKS = {
  A: `const ok = [['1h30m', 5400], ['1h 30m', 5400], ['45s', 45], ['1d', 86400], ['1d1h', 90000]].map(([t, v]) => () => m.parseDuracao(t) === v);
const err = ['', 'abc', '10', '1x', '1h x'].map((t) => () => { try { m.parseDuracao(t); return false; } catch { return true; } });`,
  B: `const f = m.formatDuracao;
const ok = [[3605, '1h 5s'], [0, '0s'], [60, '1m'], [3661, '1h 1m 1s'], [7200, '2h']].map(([v, t]) => () => f(v) === t);
const err = [-1, 1.5, -3600].map((v) => () => { try { f(v); return false; } catch (e) { return e instanceof RangeError; } });
err.push(() => m.parseDuracao(f(3605)) === 3605, () => m.parseDuracao('1h 30m') === 5400);`,
  C: `const f = m.formatDuracao;
const ok = [[3605, '1h 5s'], [0, '0s'], [604800, '1sem'], [608405, '1sem 1h 5s'], [60, '1m']].map(([v, t]) => () => f(v) === t);
const err = [-1, 1.5].map((v) => () => { try { f(v); return false; } catch (e) { return e instanceof RangeError; } });
err.push(() => m.parseDuracao('1sem') === 604800, () => m.parseDuracao('1sem 2h') === 612000, () => m.parseDuracao(f(3661)) === 3661);`,
};

function accept(work, sc) {
  writeFileSync(join(work, '_aceite.mjs'), `const m = await import('./src/duracao.mjs');\n${CHECKS[sc]}\nconsole.log([...ok, ...err].filter((c) => { try { return c(); } catch { return false; } }).length);`);
  try {
    return Number(execFileSync(process.execPath, ['_aceite.mjs'], { cwd: work, stdio: 'pipe' }).toString());
  } catch {
    return 0;
  }
}

async function run(sc, arm, n) {
  const id = `${sc}-${arm}-${n}`;
  const env = await prepare(id, sc, arm);
  const text = arm === 'S' ? PLAIN : NEXUS;
  const prompt = join(out, `${id}.pedido.txt`);
  writeFileSync(prompt, text);
  await new Promise((ok) => {
    spawn(process.execPath, [fileURLToPath(new URL('./codex.mjs', import.meta.url)), env.vault, env.work, env.token, prompt, join(out, `${id}.jsonl`)], {
      env: { ...process.env, ...(arm === 'S' ? { GN_SEM_NEXUS: '1' } : { GN_SERVER: SERVERS[arm] }) },
      stdio: 'ignore',
      windowsHide: true,
    }).on('close', ok);
  });
  const r = JSON.parse(readFileSync(join(out, `${id}.resumo.json`), 'utf8'));
  return {
    execucao: id, cenario: sc, braco: arm, rc: r.rc, segundos: r.segundos, idas: r.idas,
    entrada: r.uso?.input_tokens, cache: r.uso?.cached_input_tokens, sem_cache: r.uso && r.uso.input_tokens - r.uso.cached_input_tokens,
    saida: r.uso?.output_tokens, chamadas_nexus: r.chamadas_nexus, chars_nexus: r.caracteres_recebidos_do_nexus, comandos: r.comandos,
    chars_usuario: text.length, aceite_de_10: accept(env.work, sc),
  };
}

const rows = [];
for (let n = 1; n <= Number(reps); n++)
  for (const sc of which) {
    // Ordem dos braços alternada a cada repetição; os três em paralelo para terem as mesmas condições.
    const arms = process.env.EXP_ARMS?.split(',') ?? (n % 2 ? ['S', 'N3', 'N4'] : ['N4', 'N3', 'S']);
    rows.push(...(await Promise.all(arms.map((arm) => run(sc, arm, n)))));
    writeFileSync(join(out, 'comparacao.json'), JSON.stringify(rows, null, 1));
    console.log(rows.slice(-arms.length).map((r) => `${r.execucao} rc=${r.rc} idas=${r.idas} entrada=${r.entrada} aceite=${r.aceite_de_10}`).join(' | '));
  }
