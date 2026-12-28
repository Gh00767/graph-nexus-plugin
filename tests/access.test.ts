// Credencial e permissão por agente: cada teste tenta um contorno pelo servidor MCP real.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { PRESETS, newToken, sha256, type AgentRecord } from '../src/core/access.ts';
import { RESUME_LIMIT } from '../src/core/resume.ts';
import { DEFAULT_CONFIG, normalizeConfig, type Config } from '../src/core/scope.ts';
import { NexusService, type Actor } from '../src/core/service.ts';
import { FsPort } from '../src/mcp/fs-port.ts';

const user: Actor = { kind: 'user', name: 'eu' };
const bundle = fileURLToPath(new URL('../dist/mcp/graph-nexus-mcp.mjs', import.meta.url));

async function setup() {
  const vault = await mkdtemp(join(tmpdir(), 'gn3-'));
  const dir = join(vault, '.obsidian', 'plugins', 'graph-nexus');
  await mkdir(dir, { recursive: true });
  const tokens = { claude: newToken(), codex: newToken(), codex2: newToken(), leitor: newToken() };
  let cfg: Config = { ...DEFAULT_CONFIG, agentAccess: 'write' };
  const save = async (patch: Partial<Config>) => {
    cfg = { ...cfg, ...patch };
    await writeFile(join(dir, 'data.json'), JSON.stringify(cfg));
  };
  await save({});
  const service = new NexusService(new FsPort(vault, () => cfg), () => cfg);
  const prj = await service.createProject({ nome: 'Loja', objetivo: 'Vender', restricoes: ['sem dependências'] });
  const secret = await service.createProject({ nome: 'Sigiloso' });
  const hidden = await service.createActivity({ projeto: secret, titulo: 'Plano secreto' }, user);
  const atv = await service.createActivity({ projeto: prj, titulo: 'Analisar duração', prioridade: 'alta' }, user);
  const dependent = await service.createActivity({ projeto: prj, titulo: 'Depende de fora', depende_de: [hidden] }, user);
  const record = async (chave: keyof typeof tokens, preset: keyof typeof PRESETS, projetos: '*' | string[]): Promise<AgentRecord> => ({
    chave: chave === 'codex2' ? 'codex-2' : chave,
    nome: chave === 'codex2' ? 'codex-2' : chave,
    token_sha256: await sha256(tokens[chave]),
    permissoes: PRESETS[preset],
    projetos,
    ativo: true,
  });
  const agentes = [
    await record('claude', 'executor', [prj]),
    await record('codex', 'executor', [prj]),
    await record('codex2', 'completo', '*'),
    await record('leitor', 'leitura', '*'),
  ];
  await save({ agentes, exigirCredencial: true });
  const item = async (id: string) => (await service.load()).activities.get(id)!;
  const clients: Client[] = [];
  const connect = async (token: string, name = 'cliente') => {
    const c = new Client({ name, version: '1' });
    const env = { ...(process.env as Record<string, string>), GRAPH_NEXUS_TOKEN: token };
    await c.connect(new StdioClientTransport({ command: process.execPath, args: [bundle, '--vault', vault], env }));
    clients.push(c);
    return async (tool: string, args: Record<string, unknown> = {}) => {
      const r = (await c.callTool({ name: tool, arguments: args })) as { isError?: boolean; content: { text: string }[] };
      return r.content[0]!.text;
    };
  };
  const done = async () => {
    for (const c of clients) await c.close();
    await rm(vault, { recursive: true, force: true });
  };
  return { vault, dir, tokens, service, prj, secret, hidden, atv, dependent, item, connect, save, agentes, done };
}

test('sem credencial, token errado, revogado e último agente removido são negados', async () => {
  const m = await setup();
  try {
    for (const token of ['', 'gn_errado']) assert.match(await (await m.connect(token, 'claude-code'))('listar_projetos'), /^NEGADO/);
    const claude = await m.connect(m.tokens.claude);
    assert.ok((await claude('listar_projetos')).includes('Loja'));
    await m.save({ agentes: m.agentes.map((a) => ({ ...a, ativo: a.chave !== 'claude' })) });
    assert.match(await claude('listar_projetos'), /^NEGADO/, 'revogação vale com a conexão aberta');
    await m.save({ agentes: [] });
    assert.match(await (await m.connect('', 'claude-code'))('listar_projetos'), /^NEGADO/);
  } finally {
    await m.done();
  }
});

test('projeto não autorizado não aparece, mas a dependência dele continua valendo', async () => {
  const m = await setup();
  try {
    const claude = await m.connect(m.tokens.claude, 'codex');
    for (const out of [await claude('listar_projetos'), await claude('listar_atividades'), await claude('retomar_trabalho')]) {
      assert.ok(!out.includes('Sigiloso') && !out.includes('Plano secreto'), out);
    }
    assert.match(await claude('consultar_projeto', { projeto: m.secret }), /^NAO_ENCONTRADO/);
    assert.match(await claude('consultar_item', { id: m.hidden }), /^NAO_ENCONTRADO/);
    assert.match(await claude('obter_contexto', { projeto: m.secret }), /^NAO_ENCONTRADO/);
    assert.match(await claude('criar_atividade', { projeto: m.secret, titulo: 'x' }), /^NEGADO|^NAO_ENCONTRADO/);
    const start = await claude('iniciar_trabalho', { atividade: m.dependent, objetivo: 'x', evidencia: 'y' });
    assert.match(start, /^BLOQUEADO/);
    assert.ok(!start.includes('Plano secreto'), start);
    assert.ok(JSON.parse(await claude('retomar_trabalho')).voce.agente === 'claude', 'o nome declarado não muda a identidade');
  } finally {
    await m.done();
  }
});

test('permissões, outro agente, estados intermediários e checkpoint não servem de atalho', async () => {
  const m = await setup();
  try {
    const leitor = await m.connect(m.tokens.leitor);
    assert.match(await leitor('criar_atividade', { projeto: m.prj, titulo: 'x' }), /^NEGADO/);
    const claude = await m.connect(m.tokens.claude);
    const rev = async () => (await m.item(m.atv)).rev;
    assert.match(await claude('criar_atividade', { projeto: m.prj, titulo: 'x' }), /^NEGADO/, 'executor não cria');
    const done = { projeto: m.prj, atividade: m.atv, solicitado: 's', evidencias: ['e'] };
    assert.match(await claude('registrar_checkpoint', { ...done, estado: 'aguardando-confirmacao', revisao_esperada: await rev() }), /^NEGADO/, 'sem assumir');
    assert.ok(!(await claude('iniciar_trabalho', { atividade: m.atv, objetivo: 'o', evidencia: 'lendo' })).startsWith('NEGADO'));
    assert.match(await claude('atualizar_atividade', { atividade: m.atv, revisao_esperada: await rev(), prioridade: 'critica' }), /^NEGADO/);
    assert.match(await claude('atualizar_atividade', { atividade: m.atv, revisao_esperada: await rev(), responsavel: 'codex' }), /^NEGADO/);
    assert.match(await claude('atualizar_atividade', { atividade: m.atv, revisao_esperada: await rev(), estado: 'desconhecido' }), /^NEGADO/);
    assert.match(await claude('registrar_checkpoint', { ...done, estado: 'concluido', revisao_esperada: await rev() }), /^NEGADO/, 'executor não conclui');
    assert.match(await claude('registrar_checkpoint', { projeto: m.prj, estado: 'bloqueado', solicitado: 's', motivo_bloqueio: 'x', revisao_esperada: (await m.service.load()).projects.get(m.prj)!.rev }), /^NEGADO/);

    const other = await m.connect(m.tokens.codex2);
    assert.match(await other('atualizar_atividade', { atividade: m.atv, revisao_esperada: await rev(), titulo: 'x' }), /^NEGADO/, 'atividade alheia');
    assert.match(await other('registrar_checkpoint', { ...done, estado: 'em-andamento' }), /^NEGADO/);

    await claude('registrar_checkpoint', { ...done, estado: 'aguardando-confirmacao', revisao_esperada: await rev() });
    assert.equal((await m.item(m.atv)).estado, 'aguardando-confirmacao');
    for (const estado of ['em-andamento', 'pendente', 'concluido']) {
      assert.match(await claude('atualizar_atividade', { atividade: m.atv, revisao_esperada: await rev(), estado }), /^NEGADO/, estado);
    }
  } finally {
    await m.done();
  }
});

test('pausa do usuário, prova antiga e sessão anterior', async () => {
  const m = await setup();
  try {
    const first = await m.connect(m.tokens.codex2);
    const rev = async () => (await m.item(m.atv)).rev;
    await first('iniciar_trabalho', { atividade: m.atv, objetivo: 'o', evidencia: 'e' });
    const second = await m.connect(m.tokens.codex2);
    assert.match(await second('iniciar_trabalho', { atividade: m.atv, objetivo: 'o', evidencia: 'e' }), /^CONFLITO/);
    assert.ok(!(await second('iniciar_trabalho', { atividade: m.atv, objetivo: 'o', evidencia: 'e', retomar: true })).startsWith('CONFLITO'));

    await m.service.updateActivity(m.atv, { estado: 'pausado' }, await rev(), user);
    assert.match(await second('iniciar_trabalho', { atividade: m.atv, objetivo: 'o', evidencia: 'e' }), /^NEGADO/);
    await m.service.updateActivity(m.atv, { estado: 'em-andamento' }, await rev(), user);
    await second('registrar_checkpoint', { projeto: m.prj, atividade: m.atv, estado: 'em-andamento', solicitado: 's', evidencias: ['antiga'] });
    await new Promise((r) => setTimeout(r, 20));
    await m.service.updateActivity(m.atv, { estado: 'pausado' }, await rev(), user);
    await m.service.updateActivity(m.atv, { estado: 'em-andamento' }, await rev(), user);
    assert.match(await second('atualizar_atividade', { atividade: m.atv, revisao_esperada: await rev(), estado: 'concluido' }), /^NEGADO/);
  } finally {
    await m.done();
  }
});

test('entrega entre agentes: registrar, liberar e o outro retomar', async () => {
  const m = await setup();
  try {
    const claude = await m.connect(m.tokens.claude);
    await claude('iniciar_trabalho', { atividade: m.atv, objetivo: 'o', evidencia: 'e', com_contexto: false });
    const out = await claude('registrar_checkpoint', {
      projeto: m.prj, atividade: m.atv, estado: 'pausado', solicitado: 'Implementar', executado: ['função criada'], evidencias: ['node --test: 3/3'],
      proxima_acao: 'tratar erros', revisao_esperada: (await m.item(m.atv)).rev, liberar: true,
    });
    assert.ok(out.includes('"aplicado":true'), out);
    const codex = await m.connect(m.tokens.codex);
    const text = await codex('retomar_trabalho');
    const back = JSON.parse(text);
    assert.equal(back.atividade.id, m.atv);
    assert.equal(back.proxima_acao, 'tratar erros');
    assert.deepEqual(back.restricoes, ['sem dependências']);
    assert.equal(back.ultimo_checkpoint.por, 'claude');
    assert.ok(text.length <= RESUME_LIMIT);
    assert.ok(!(await codex('iniciar_trabalho', { atividade: m.atv, objetivo: 'o', evidencia: 'e' })).startsWith('NEGADO'));
    assert.ok(!(await readFile(join(m.dir, 'data.json'), 'utf8')).includes(m.tokens.claude), 'token não fica no cofre');
  } finally {
    await m.done();
  }
});

test('configuração antiga ou malformada não afrouxa nada', () => {
  assert.deepEqual(normalizeConfig({ agentAccess: 'write' }).agentes, []);
  const cfg = normalizeConfig({ userName: 'gab', agentes: [{ chave: 'a', token_sha256: 'x', permissoes: ['concluir', 'tudo'] }, { chave: 'A', token_sha256: 'y' }, { chave: 'gab', token_sha256: 'z' }, null], exigirCredencial: true });
  assert.deepEqual(cfg.agentes.map((a) => [a.chave, a.permissoes, a.projetos]), [['a', ['concluir'], []]]);
  assert.equal(cfg.exigirCredencial, true);
});
