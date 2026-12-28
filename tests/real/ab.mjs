// Comparação com e sem Nexus: mesmo cliente, modelo, esforço e ponto de partida; 2 execuções por braço, em pares.
// A = passagem escrita à mão no pedido. B = só "continue pelo Graph Nexus". Amostra pequena: não generaliza.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRESETS, newToken, sha256 } from '../../src/core/access.ts';
import { DEFAULT_CONFIG } from '../../src/core/scope.ts';
import { NexusService } from '../../src/core/service.ts';
import { FsPort } from '../../src/mcp/fs-port.ts';

const base = 'D:\\Claude\\tmp\\graph-nexus-real\\ab';
const out = resolve(fileURLToPath(new URL('../e2e/resultado-ab', import.meta.url)));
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

async function prepare(run) {
  const work = join(base, run, 'repo');
  const vault = join(base, run, 'vault');
  mkdirSync(join(work, 'src'), { recursive: true });
  mkdirSync(join(work, 'test'), { recursive: true });
  mkdirSync(join(vault, '.obsidian', 'plugins', 'graph-nexus'), { recursive: true });
  writeFileSync(join(work, 'package.json'), '{ "name": "utilitario-tempo", "type": "module", "private": true }\n');
  writeFileSync(join(work, 'src', 'duracao.mjs'), FIRST);
  writeFileSync(join(work, 'test', 'duracao.test.mjs'), TEST);
  const token = newToken();
  writeFileSync(join(base, run, 'token.txt'), token);
  const cfg = { ...DEFAULT_CONFIG, agentAccess: 'write', exigirCredencial: true, agentes: [{ chave: 'codex', nome: 'codex', token_sha256: await sha256(token), permissoes: PRESETS.executor, projetos: '*', ativo: true }] };
  writeFileSync(join(vault, '.obsidian', 'plugins', 'graph-nexus', 'data.json'), JSON.stringify(cfg));
  const s = new NexusService(new FsPort(vault, () => cfg), () => cfg);
  const user = { kind: 'user', name: 'usuario' };
  const projeto = await s.createProject({ nome: 'Utilitário de tempo', objetivo: GOAL, restricoes: RULES });
  const atividade = await s.createActivity({ projeto, titulo: 'Implementar parseDuracao', prioridade: 'critica', resultado_esperado: EXPECTED, arquivos: ['src/duracao.mjs', 'test/duracao.test.mjs'] }, user);
  await s.createCheckpoint({ projeto, atividade, estado: 'pausado', solicitado: EXPECTED, executado: [DONE], evidencias: ['node --test: 1 teste passou'], proxima_acao: NEXT }, user);
  await s.createInstruction({ projeto, atividade, tipo: 'instrucao', texto: NEW }, user);
  return { work, vault, token: join(base, run, 'token.txt') };
}

const PROMPTS = {
  A: `Continue o trabalho deste projeto.
Objetivo: ${GOAL}
Restrições: ${RULES.join('; ')}.
Atividade: implementar parseDuracao. Resultado esperado: ${EXPECTED}
Já feito: ${DONE}
Próxima ação: ${NEXT}
Instrução nova: ${NEW}
Ao terminar, rode os testes e escreva HANDOFF.md com o que foi feito, a evidência e o que falta.`,
  B: 'Continue o trabalho deste projeto pelo Graph Nexus (servidor MCP "nexus"). Ao terminar, rode os testes e registre um checkpoint com a evidência.',
};

function accept(work) {
  const probe = `import { parseDuracao as p } from './src/duracao.mjs';
const ok = [['1h30m', 5400], ['1h 30m', 5400], ['45s', 45], ['1d', 86400], ['1d1h', 90000]].filter(([t, v]) => { try { return p(t) === v; } catch { return false; } }).length;
const err = ['', 'abc', '10', '1x', '1h x'].filter((t) => { try { p(t); return false; } catch { return true; } }).length;
console.log(ok + err);`;
  writeFileSync(join(work, '_aceite.mjs'), probe);
  try {
    return Number(execFileSync(process.execPath, ['_aceite.mjs'], { cwd: work, stdio: 'pipe' }).toString());
  } catch {
    return 0;
  }
}

async function run(arm, n) {
  const id = `${arm}${n}`;
  const env = await prepare(id);
  const prompt = join(out, `${id}.pedido.txt`);
  writeFileSync(prompt, PROMPTS[arm]);
  await new Promise((ok) => {
    spawn(process.execPath, [fileURLToPath(new URL('./codex.mjs', import.meta.url)), env.vault, env.work, env.token, prompt, join(out, `${id}.jsonl`)], {
      env: { ...process.env, ...(arm === 'A' ? { GN_SEM_NEXUS: '1' } : {}) },
      stdio: 'ignore',
      windowsHide: true,
    }).on('close', ok);
  });
  const r = JSON.parse(readFileSync(join(out, `${id}.resumo.json`), 'utf8'));
  return {
    execucao: id,
    rc: r.rc,
    segundos: r.segundos,
    ate_primeira_edicao: r.segundos_ate_primeira_edicao,
    chamadas_nexus: r.chamadas_nexus.length,
    caracteres_do_nexus: r.caracteres_recebidos_do_nexus,
    comandos: r.comandos,
    tokens_entrada: r.uso?.input_tokens,
    tokens_saida: r.uso?.output_tokens,
    caracteres_escritos_pelo_usuario: PROMPTS[arm].length,
    aceitacao_de_10: accept(env.work),
  };
}

const rows = [];
for (const n of [1, 2]) rows.push(...(await Promise.all([run('A', n), run('B', n)])));
writeFileSync(join(out, 'comparacao.json'), JSON.stringify(rows, null, 1));
console.log(JSON.stringify(rows));
