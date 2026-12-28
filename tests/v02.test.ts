import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { agentViews, type Presence } from '../src/core/agents.ts';
import { parse } from '../src/core/frontmatter.ts';
import { DEFAULT_CONFIG, type Config } from '../src/core/scope.ts';
import { NexusError } from '../src/core/schema.ts';
import { NexusService, type Actor } from '../src/core/service.ts';
import { connectStatus, relations } from '../src/interop/connect.ts';
import { FsPort } from '../src/mcp/fs-port.ts';

const user: Actor = { kind: 'user', name: 'eu' };
const claude: Actor = { kind: 'agent', name: 'claude-code' };
const code = (c: NexusError['code']) => (e: unknown) => e instanceof NexusError && e.code === c;
const bundle = fileURLToPath(new URL('../dist/mcp/graph-nexus-mcp.mjs', import.meta.url));

async function setup(extra: Partial<Config> = {}) {
  const vault = await mkdtemp(join(tmpdir(), 'gn2-'));
  const dir = join(vault, '.obsidian', 'plugins', 'graph-nexus');
  await mkdir(dir, { recursive: true });
  const cfg: Config = { ...DEFAULT_CONFIG, agentAccess: 'write', ...extra };
  await writeFile(join(dir, 'data.json'), JSON.stringify(cfg));
  const service = new NexusService(new FsPort(vault, () => cfg), () => cfg);
  const prj = await service.createProject({ nome: 'Loja' });
  const atv = await service.createActivity({ projeto: prj, titulo: 'Checkout' }, user);
  const rev = async () => (await service.load()).activities.get(atv)!.rev;
  return { vault, dir, service, prj, atv, rev, done: () => rm(vault, { recursive: true, force: true }) };
}

async function client(vault: string, name: string) {
  const c = new Client({ name, version: '1' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [bundle, '--vault', vault] }));
  const call = async (tool: string, args: Record<string, unknown> = {}) => {
    const r = (await c.callTool({ name: tool, arguments: args })) as { isError?: boolean; content: { text: string }[] };
    return r.content[0]!.text;
  };
  return { c, call };
}

test('agente não conclui passando por outro estado nem conclui projeto por checkpoint', async () => {
  const m = await setup();
  try {
    await m.service.updateActivity(m.atv, { estado: 'aguardando-confirmacao' }, await m.rev(), user);
    await assert.rejects(m.service.updateActivity(m.atv, { estado: 'pendente' }, await m.rev(), claude), code('NEGADO'));
    const prjRev = (await m.service.load()).projects.get(m.prj)!.rev;
    await assert.rejects(
      m.service.createCheckpoint({ projeto: m.prj, estado: 'concluido', solicitado: 'x', evidencias: ['y'] }, claude, { revisao_esperada: prjRev }),
      code('NEGADO'),
    );
    assert.equal((await m.service.load()).checkpoints.length, 0);
  } finally {
    await m.done();
  }
});

test('histórico, ordem, arquivamento, instruções e propostas', async () => {
  const m = await setup({ agentesSoPropoem: true });
  try {
    const s = m.service;
    const b = await s.createActivity({ projeto: m.prj, titulo: 'B' }, user);
    await s.updateActivity(m.atv, { prioridade: 'alta' }, await m.rev(), user);
    assert.ok((await s.load()).events.some((e) => e.tipo === 'prioridade' && e.detalhe === 'media → alta' && e.origem === 'interface'));
    const before = (await s.load()).activities.get(b)!.atualizado;
    await s.reorder([b, m.atv]);
    const idx = await s.load();
    assert.deepEqual([idx.activities.get(b)!.ordem, idx.activities.get(m.atv)!.ordem, idx.activities.get(b)!.atualizado], [10, 20, before]);
    await assert.rejects(s.updateActivity(m.atv, { prioridade: 'baixa' }, await m.rev(), claude), code('NEGADO'));
    await assert.rejects(s.updateActivity(m.atv, { arquivado: true }, await m.rev(), claude), code('NEGADO'));

    const ins = await s.createInstruction({ projeto: m.prj, texto: 'pare', tipo: 'pausa', para: 'claude' }, user);
    await assert.rejects(s.createInstruction({ projeto: m.prj, texto: 'x' }, claude), code('NEGADO'));
    const irev = async () => (await s.load()).instructions[0]!.rev;
    await assert.rejects(s.respondInstruction(ins, 'recebida', '', await irev(), { kind: 'agent', name: 'codex' }), code('NEGADO'));
    await s.respondInstruction(ins, 'aceita', 'ok', await irev(), claude);
    await assert.rejects(s.respondInstruction(ins, 'recebida', '', await irev(), claude), code('INVALIDO'));

    const p1 = await s.createProposal({ alvo: m.atv, mudanca: { prioridade: 'critica' }, motivo: 'urgente' }, claude);
    const prop = async (id: string) => (await s.load()).proposals.find((p) => p.id === id)!;
    await assert.rejects(s.resolveProposal(p1, true, (await prop(p1)).rev, claude), code('NEGADO'));
    await s.resolveProposal(p1, true, (await prop(p1)).rev, user);
    assert.equal((await s.load()).activities.get(m.atv)!.prioridade, 'critica');
    const p2 = await s.createProposal({ alvo: m.atv, mudanca: { titulo: 'Novo' } }, claude);
    await s.updateActivity(m.atv, { proxima_acao: 'mudou' }, await m.rev(), user);
    await assert.rejects(s.resolveProposal(p2, true, (await prop(p2)).rev, user), code('CONFLITO'));
    assert.equal((await prop(p2)).situacao, 'pendente');

    // Compatibilidade: tipos novos e histórico não usam os tipos que a 0.1 lê.
    const files = await readdir(join(m.vault, 'Nexus'), { recursive: true });
    const history = files.find((f) => String(f).includes('Historico') && String(f).endsWith('.md'))!;
    const raw = await readFile(join(m.vault, 'Nexus', String(history)), 'utf8');
    const parsed = parse(raw);
    assert.ok(parsed.ok && parsed.data.nexus === undefined);
  } finally {
    await m.done();
  }
});

test('MCP: um agente assume, registra e outro retoma; presença e estado honestos', async () => {
  const m = await setup();
  const a = await client(m.vault, 'claude-code');
  const b = await client(m.vault, 'codex');
  try {
    const started = await a.call('iniciar_trabalho', { atividade: m.atv, objetivo: 'fazer', evidencia: 'lendo o código' });
    assert.match(started, /revisao/);
    assert.match(await b.call('iniciar_trabalho', { atividade: m.atv, objetivo: 'x', evidencia: 'y' }), /^(NEGADO|CONFLITO)/);
    const presences = async () => {
      const d = join(m.dir, 'agentes');
      return Promise.all((await readdir(d)).map(async (f) => JSON.parse(await readFile(join(d, f), 'utf8')) as Presence));
    };
    let views = agentViews(await m.service.load(), await presences(), new Date());
    const cl = views.find((v) => v.chave === 'claude')!;
    assert.deepEqual([cl.conexao, cl.execucao], ['conectado', 'ativa']);
    views = agentViews(await m.service.load(), await presences(), new Date(Date.now() + 3600000));
    assert.equal(views.find((v) => v.chave === 'claude')!.execucao, 'desconhecida');
    await a.call('registrar_checkpoint', {
      projeto: m.prj, atividade: m.atv, estado: 'pausado', solicitado: 'fazer', executado: ['metade'],
      testes: ['unitário'], proxima_acao: 'terminar', revisao_esperada: await m.rev(),
    });
    const ctx = await b.call('obter_contexto', { projeto: m.prj, atividade: m.atv });
    assert.ok(ctx.includes('metade') && ctx.includes('terminar'));

    // Conhecimento: só as notas associadas pelo usuário, inclusive fora do escopo.
    await writeFile(join(m.vault, 'Ref.md'), '# Ref\n<!-- graph-connect:ab -->\n[[Alvo]]\n\nDepende:: [[Outro]]\n[[Solto]]\n', 'utf8');
    const p = (await m.service.load()).projects.get(m.prj)!;
    assert.match(await a.call('propor_alteracao', { alvo: m.prj, mudanca: { notas_relacionadas: ['[[Ref]]'] }, motivo: 'doc' }), /pendente/);
    await m.service.updateProject(m.prj, { notas_relacionadas: ['[[Ref]]', '[[Sumiu]]'] }, p.rev);
    const k = JSON.parse(await a.call('consultar_conhecimento', { projeto: m.prj })) as { notas: { situacao: string; relacoes: unknown[] }[] };
    assert.deepEqual(k.notas.map((n) => [n.situacao, n.relacoes.length]), [['ok', 3], ['ausente', 0]]);
    assert.match(await a.call('consultar_novidades', { projeto: m.prj }), /consultado_em/);
  } finally {
    await a.c.close();
    await b.c.close();
    await m.done();
  }
});

test('Graph Connect: detecção por versão e origem dos links', () => {
  const list = '["graph-connect"]';
  assert.equal(connectStatus('{"id":"graph-connect","version":"1.4.0"}', list).suporte, 'suportado');
  assert.equal(connectStatus('{"id":"graph-connect","version":"2.0.0"}', '[]').suporte, 'nao-testado');
  assert.equal(connectStatus(null, list).suporte, 'ausente');
  const text = '<!-- graph-connect:x -->\n[[A]]\n[[B]]\n<!-- graph-connect-section -->\n### Conexões\n- [[C]]\n<!-- /graph-connect-section -->\nAliado:: [[D]]';
  assert.deepEqual(relations(text).map((r) => r.origem), ['connect', 'obsidian', 'connect', 'connect']);
  assert.ok(relations(text, false).every((r) => r.origem === 'obsidian'));
});
