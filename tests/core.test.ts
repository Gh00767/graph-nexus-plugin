import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildContext, toMarkdown } from '../src/core/context.ts';
import { parse, update } from '../src/core/frontmatter.ts';
import type { Port } from '../src/core/port.ts';
import { operation, suggest } from '../src/core/rules.ts';
import { DEFAULT_CONFIG, inScope, type Config } from '../src/core/scope.ts';
import { NexusError } from '../src/core/schema.ts';
import { NexusService, type Actor } from '../src/core/service.ts';

const user: Actor = { kind: 'user', name: 'eu' };
const agent: Actor = { kind: 'agent', name: 'ia' };

function memory(files = new Map<string, string>(), cfg: Config = DEFAULT_CONFIG) {
  const port: Port = {
    async list() {
      return [...files.keys()].filter((p) => inScope(p, cfg));
    },
    async read(p) {
      return files.get(p)!;
    },
    async process(p, fn) {
      files.set(p, fn(files.get(p)!));
    },
    async create(p, c) {
      if (files.has(p)) throw new Error('já existe');
      files.set(p, c);
    },
  };
  return { files, service: new NexusService(port, () => cfg) };
}

const code = (c: NexusError['code']) => (e: unknown) => e instanceof NexusError && e.code === c;

async function seeded() {
  const m = memory();
  const s = m.service;
  const prj = await s.createProject({ nome: 'Loja', objetivo: 'Vender', proxima_acao: 'Desenhar', prioridade: 'alta' });
  const a = await s.createActivity({ projeto: prj, titulo: 'Base', prioridade: 'baixa', resultado_esperado: 'ok' }, user);
  const b = await s.createActivity({ projeto: prj, titulo: 'Checkout', prioridade: 'critica', depende_de: [a] }, user);
  return { ...m, prj, a, b };
}

test('cria e edita projeto; persiste após "reinício"', async () => {
  const { files, service, prj } = await seeded();
  const before = (await service.load()).projects.get(prj)!;
  assert.equal(before.path, 'Nexus/Loja/Loja.md');
  await service.updateProject(prj, { descricao: 'Loja virtual', estado: 'pausado' }, before.rev);
  const after = (await memory(files).service.load()).projects.get(prj)!;
  assert.equal(after.descricao, 'Loja virtual');
  assert.equal(after.estado, 'pausado');
});

test('cria atividade e altera prioridade', async () => {
  const { service, a } = await seeded();
  const x = (await service.load()).activities.get(a)!;
  await service.updateActivity(a, { prioridade: 'alta' }, x.rev, user);
  assert.equal((await service.load()).activities.get(a)!.prioridade, 'alta');
});

test('dependência bloqueia início/conclusão, ciclos são recusados e a sugestão herda prioridade', async () => {
  const { service, a, b, prj } = await seeded();
  let index = await service.load();
  await assert.rejects(service.updateActivity(b, { estado: 'em-andamento' }, index.activities.get(b)!.rev, user), code('BLOQUEADO'));
  await assert.rejects(service.updateActivity(a, { depende_de: [b] }, index.activities.get(a)!.rev, user), code('INVALIDO'));
  await assert.rejects(service.updateActivity(a, { depende_de: [a] }, index.activities.get(a)!.rev, user), code('INVALIDO'));
  await service.createActivity({ projeto: prj, titulo: 'Solta', prioridade: 'alta' }, user);
  index = await service.load();
  const s = suggest(index.activities, index.projects, new Date());
  assert.equal(s[0]!.atividade.id, a);
  assert.equal(s[0]!.prioridade_efetiva, 'critica');
  assert.ok(!s.some((x) => x.atividade.id === b));
});

test('proteção contra sobrescrita: edição externa gera CONFLITO e preserva o arquivo', async () => {
  const { files, service, a } = await seeded();
  const x = (await service.load()).activities.get(a)!;
  const edited = `${files.get(x.path)!}\nlinha do usuário\n`;
  files.set(x.path, edited);
  await assert.rejects(service.updateActivity(a, { titulo: 'Outro' }, x.rev, user), code('CONFLITO'));
  assert.equal(files.get(x.path), edited);
});

test('dados inválidos: recusados na escrita, sinalizados na leitura, sem reescrever', async () => {
  const { files, service, prj } = await seeded();
  await assert.rejects(service.createProject({ nome: ' ' }), code('INVALIDO'));
  await assert.rejects(service.createActivity({ projeto: prj, titulo: 'x', prioridade: 'urgente' as never }, user), code('INVALIDO'));
  await assert.rejects(service.createActivity({ projeto: prj, titulo: 'x', estado: 'bloqueado' }, user), code('INVALIDO'));
  await assert.rejects(service.createActivity({ projeto: prj, titulo: 'x', para_dia: 'amanhã' }, user), code('INVALIDO'));
  const broken = '---\nnexus: atividade\nid: [\n---\n';
  files.set('Nexus/q.md', broken);
  files.set('Nexus/e.md', `---\nnexus: atividade\nid: atv-x\nprojeto: ${prj}\nestado: voando\n---\n`);
  files.set('Nexus/comum.md', '# nota comum');
  const index = await service.load();
  assert.equal(index.activities.get('atv-x')!.estado, 'desconhecido');
  assert.ok(index.warnings.some((w) => w.includes('YAML inválido')));
  assert.equal(files.get('Nexus/q.md'), broken);
});

test('edição preserva comentário, chave alheia, CRLF, corpo e texto que parece número', () => {
  const src = '---\r\n# meu comentário\r\naliases: [a]\r\nestado: pendente\r\n---\r\nCorpo\r\n---\r\nfim';
  const out = update(src, { estado: 'pausado', nome: 'true', descricao: '12' });
  assert.ok(out.includes('# meu comentário\r\n') && out.includes('aliases:'));
  assert.ok(out.endsWith('\r\n---\r\nCorpo\r\n---\r\nfim'));
  const p = parse(out);
  assert.ok(p.ok && p.data.nome === 'true' && p.data.descricao === '12');
  assert.ok(update('Só corpo', { id: 'x' }).endsWith('\n\nSó corpo'));
});

test('escopo: pasta parecida, pasta oculta e caminho absoluto ficam fora', () => {
  for (const p of ['Nexus-privado/a.md', 'Nexus/.x/a.md', 'Nexus/../a.md', 'C:/a.md', 'Outra/a.md', 'Nexus/a.txt']) {
    assert.equal(inScope(p, DEFAULT_CONFIG), false, p);
  }
  assert.equal(inScope('Outra/a.md', { ...DEFAULT_CONFIG, notes: ['Outra/a.md'] }), true);
});

test('adota nota existente sem perder conteúdo', async () => {
  const { files, service } = memory(new Map([['Diario/Ideia.md', '---\ntags: [x]\n---\nTexto meu\n']]), {
    ...DEFAULT_CONFIG,
    notes: ['Diario/Ideia.md'],
  });
  const id = await service.adoptNote('Diario/Ideia.md', {});
  assert.equal((await service.load()).projects.get(id)!.nome, 'Ideia');
  assert.ok(files.get('Diario/Ideia.md')!.includes('Texto meu') && files.get('Diario/Ideia.md')!.includes('tags:'));
});

test('agente só conclui com evidência e não confirma no lugar do usuário', async () => {
  const { service, a, prj } = await seeded();
  let x = (await service.load()).activities.get(a)!;
  await assert.rejects(service.updateActivity(a, { estado: 'concluido' }, x.rev, agent), code('NEGADO'));
  await service.updateActivity(a, { estado: 'em-andamento', responsavel: 'ia' }, x.rev, agent);
  x = (await service.load()).activities.get(a)!;
  const r = await service.createCheckpoint(
    { projeto: prj, atividade: a, estado: 'aguardando-confirmacao', solicitado: 'fazer', evidencias: ['teste passou'] },
    agent,
    { revisao_esperada: x.rev },
  );
  assert.equal(r.aplicado, true);
  x = (await service.load()).activities.get(a)!;
  await assert.rejects(service.updateActivity(a, { estado: 'concluido' }, x.rev, agent), code('NEGADO'));
  await service.updateActivity(a, { estado: 'concluido' }, x.rev, user);
});

test('checkpoint com revisão velha não cria histórico', async () => {
  const { service, a, prj } = await seeded();
  await assert.rejects(
    service.createCheckpoint({ projeto: prj, atividade: a, estado: 'pausado', solicitado: 'x' }, agent, { revisao_esperada: 'velha' }),
    code('CONFLITO'),
  );
  assert.equal((await service.load()).checkpoints.length, 0);
});

test('operação: só "informada" com evidência recente', async () => {
  const { service, a } = await seeded();
  const x = (await service.load()).activities.get(a)!;
  const now = new Date('2026-01-01T12:00:00Z');
  const signal = { ...x, operacao_por: 'ia', operacao_sinal_em: '2026-01-01T11:55:00Z', operacao_evidencia: 'log' };
  assert.equal(operation({ ...x, estado: 'em-andamento' }, now).status, 'nenhuma');
  assert.equal(operation(signal, now).status, 'informada');
  assert.equal(operation(signal, new Date('2026-01-01T13:00:00Z')).status, 'desconhecida');
  assert.equal(operation({ ...signal, operacao_evidencia: '' }, now).status, 'desconhecida');
});

test('contexto: níveis, ausências, limite e nada de outros projetos', async () => {
  const { service, prj, a } = await seeded();
  const other = await service.createProject({ nome: 'Segredo' });
  await service.createDecision({ projeto: other, titulo: 'oculta', decisao: 'não vazar' }, user);
  for (let i = 0; i < 12; i++) {
    await service.createDecision({ projeto: prj, titulo: `D${i}`, decisao: 'y'.repeat(900) }, user);
  }
  const index = await service.load();
  const min = buildContext(index, { projectId: prj, activityId: a, level: 'minimo' });
  assert.equal(min.decisoes, undefined);
  const full = buildContext(index, { projectId: prj, activityId: a, level: 'completo' });
  const md = toMarkdown(full);
  assert.ok(md.length <= 15000 && md.includes('Base') && !md.includes('não vazar'));
  assert.ok(full.omitidos.length > 0 && full.ausentes.includes('checkpoints e evidências'));
  assert.ok(toMarkdown(buildContext(index, { projectId: prj })).length <= 5000);
});
