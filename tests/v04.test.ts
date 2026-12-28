// 0.4: escolha do projeto sem adivinhar, checkpoint da atividade certa e cortes declarados.
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { RESUME_LIMIT, resume } from '../src/core/resume.ts';
import { DEFAULT_CONFIG, normalizeConfig, type Config } from '../src/core/scope.ts';
import { NexusService, type Actor } from '../src/core/service.ts';
import { FsPort } from '../src/mcp/fs-port.ts';

const user: Actor = { kind: 'user', name: 'eu' };
const agent: Actor = { kind: 'agent', name: 'codex' };

async function setup() {
  const vault = await mkdtemp(join(tmpdir(), 'gn4-'));
  const cfg: Config = { ...DEFAULT_CONFIG, agentAccess: 'write' };
  return new NexusService(new FsPort(vault, () => cfg), () => cfg);
}

test('projeto: único, selecionado, ambíguo e indisponível', async () => {
  const s = await setup();
  const a = await s.createProject({ nome: 'A' });
  let index = await s.load();
  assert.equal((resume(index, agent) as { projeto: { id: string } }).projeto.id, a);
  const b = await s.createProject({ nome: 'B' });
  index = await s.load();
  const amb = resume(index, agent) as { escolha_necessaria: string; projetos: unknown[] };
  assert.match(amb.escolha_necessaria, /Pergunte ao usuário/);
  assert.equal(amb.projetos.length, 2);
  assert.equal((resume(index, agent, undefined, new Date(), b) as { projeto: { id: string } }).projeto.id, b);
  assert.match((resume(index, agent, undefined, new Date(), 'prj-sumiu') as { escolha_necessaria: string }).escolha_necessaria, /indisponível/);
  assert.equal((resume(index, agent, a, new Date(), b) as { projeto: { id: string } }).projeto.id, a);
  assert.equal(normalizeConfig({ projetoAtual: b }).projetoAtual, b);
});

test('checkpoint de outra atividade não vale; decisões da atividade primeiro; corte declarado', async () => {
  const s = await setup();
  const p = await s.createProject({ nome: 'A', restricoes: ['sem dependências'] });
  const alta = await s.createActivity({ projeto: p, titulo: 'Priorizada', prioridade: 'alta' }, user);
  const outra = await s.createActivity({ projeto: p, titulo: 'Outra', prioridade: 'baixa' }, user);
  await s.createCheckpoint({ projeto: p, atividade: outra, estado: 'pendente', solicitado: 'x', proxima_acao: 'publicar' }, user);
  await s.createDecision({ projeto: p, atividade: alta, titulo: 'Relevante', decisao: 'usar X' }, user);
  for (let n = 0; n < 4; n++) await s.createDecision({ projeto: p, atividade: outra, titulo: `Ruído ${n}`, decisao: 'y' }, user);
  const out = resume(await s.load(), agent) as any;
  assert.equal(out.atividade.id, alta);
  assert.notEqual(out.proxima_acao, 'publicar');
  assert.equal(out.ultimo_checkpoint, undefined);
  assert.match(out.decisoes[0], /Relevante/);
  assert.ok(out.omitidos.some((x: string) => x.includes('decisoes')));
  assert.deepEqual(out.restricoes, ['sem dependências']);
  assert.ok(JSON.stringify(out).length <= RESUME_LIMIT + 200);
});

test('nota sem permissão de progresso é negada; texto cortado é avisado', async () => {
  const s = await setup();
  const p = await s.createProject({ nome: 'A' });
  const x = await s.createActivity({ projeto: p, titulo: 'T', resultado_esperado: 'z'.repeat(500) }, user);
  const rec = { chave: 'codex', nome: 'codex', token_sha256: '', permissoes: ['contexto' as const], projetos: '*' as const, ativo: true };
  const a = (await s.load()).activities.get(x)!;
  await assert.rejects(s.updateActivity(x, { nota: 'oi' } as never, a.rev, { ...agent, agent: rec }), /NEGADO|[Pp]ermiss/);
  const out = resume(await s.load(), agent) as any;
  assert.ok(out.omitidos.some((m: string) => m.includes('encurtados')));
});
