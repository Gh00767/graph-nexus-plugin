// Cliente MCP real (stdio) contra o bundle final, em cofre temporário. Rode depois do build.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { DEFAULT_CONFIG } from '../src/core/scope.ts';
import { NexusService } from '../src/core/service.ts';
import { FsPort } from '../src/mcp/fs-port.ts';

const bundle = fileURLToPath(new URL('../dist/mcp/graph-nexus-mcp.mjs', import.meta.url));

async function vaultWith(agentAccess: string) {
  const vault = await mkdtemp(join(tmpdir(), 'gn-mcp-'));
  const dir = join(vault, '.obsidian', 'plugins', 'graph-nexus');
  await mkdir(dir, { recursive: true });
  const set = (access: string) => writeFile(join(dir, 'data.json'), JSON.stringify({ ...DEFAULT_CONFIG, agentAccess: access }));
  await set(agentAccess);
  const cfg = () => DEFAULT_CONFIG;
  const service = new NexusService(new FsPort(vault, cfg), cfg);
  return { vault, set, service };
}

async function connect(vault: string, ...extra: string[]) {
  const client = new Client({ name: 'teste', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [bundle, '--vault', vault, ...extra] }));
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
    return { error: !!r.isError, text: r.content[0]!.text };
  };
  return { client, call };
}

test('MCP: leitura, permissão relida a cada chamada, escrita e conflito', async () => {
  const { vault, set, service } = await vaultWith('read');
  const prj = await service.createProject({ nome: 'Demo' });
  const { client, call } = await connect(vault);
  try {
    const names = (await client.listTools()).tools.map((t) => t.name);
    assert.equal(names.length, 17);
    assert.ok((await call('listar_projetos')).text.includes(prj));
    assert.match((await call('criar_atividade', { projeto: prj, titulo: 'a' })).text, /^NEGADO/);
    await set('write');
    const created = JSON.parse((await call('criar_atividade', { projeto: prj, titulo: 'a' })).text) as { id: string };
    const rev0 = (await service.load()).activities.get(created.id)!.rev;
    assert.match((await call('atualizar_atividade', { atividade: created.id, revisao_esperada: rev0, operacao_evidencia: 'x' })).text, /^NEGADO/);
    await call('iniciar_trabalho', { atividade: created.id, objetivo: 'o', evidencia: 'início' });
    const rev = (await service.load()).activities.get(created.id)!.rev;
    const ok = await call('atualizar_atividade', { atividade: created.id, revisao_esperada: rev, operacao_evidencia: 'rodando teste' });
    assert.equal(ok.error, false, ok.text);
    const stale = await call('atualizar_atividade', { atividade: created.id, revisao_esperada: rev, titulo: 'b' });
    assert.match(stale.text, /^CONFLITO/);
    assert.ok((await call('obter_contexto', { projeto: prj, atividade: created.id })).text.includes('Informada por teste'));
    assert.match((await call('obter_contexto', { projeto: '../x' })).text, /^NAO_ENCONTRADO/);
    await set('off');
    assert.match((await call('listar_projetos')).text, /^NEGADO/);
  } finally {
    await client.close();
    await rm(vault, { recursive: true, force: true });
  }
});

test('MCP --read-only não oferece escrita; sem data.json nega tudo', async () => {
  const { vault } = await vaultWith('write');
  const ro = await connect(vault, '--read-only');
  assert.equal((await ro.client.listTools()).tools.length, 10);
  await ro.client.close();
  await rm(join(vault, '.obsidian'), { recursive: true });
  const none = await connect(vault);
  assert.match((await none.call('listar_projetos')).text, /^NEGADO/);
  await none.client.close();
  await rm(vault, { recursive: true, force: true });
});

test('duas escritas concorrentes com a mesma revisão: só uma vence', async () => {
  const { vault, service } = await vaultWith('write');
  const prj = await service.createProject({ nome: 'Corrida' });
  const rev = (await service.load()).projects.get(prj)!.rev;
  const cfg = () => DEFAULT_CONFIG;
  const other = new NexusService(new FsPort(vault, cfg), cfg);
  const results = await Promise.allSettled([
    service.updateProject(prj, { descricao: 'um' }, rev),
    other.updateProject(prj, { descricao: 'dois' }, rev),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  await rm(vault, { recursive: true, force: true });
});

test('junção que sai do cofre é recusada', async () => {
  const { vault } = await vaultWith('write');
  const outside = await mkdtemp(join(tmpdir(), 'gn-fora-'));
  await writeFile(join(outside, 'x.md'), 'segredo');
  await mkdir(join(vault, 'Nexus'));
  await symlink(outside, join(vault, 'Nexus', 'atalho'), 'junction');
  const port = new FsPort(vault, () => DEFAULT_CONFIG);
  assert.deepEqual(await port.list(), []);
  await assert.rejects(port.read('Nexus/atalho/x.md'), /sai do cofre/);
  await assert.rejects(port.create('Nexus/atalho/y.md', 'y'), /sai do cofre/);
  assert.equal(await readFile(join(outside, 'x.md'), 'utf8'), 'segredo');
  await rm(vault, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
});
