// Adaptador MCP local (stdio). Sem exclusão, shell, rede ou parâmetro de caminho: tudo por id.
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { LEVELS, SECTIONS, buildContext, toMarkdown } from '../core/context.ts';
import { connectStatus, notePath, relations } from '../interop/connect.ts';
import { INTEROP_FORMAT, type Knowledge } from '../interop/contract.ts';
import { revision } from '../core/revision.ts';
import { blockReasons, dependencies, dependents, operation, suggest } from '../core/rules.ts';
import { NexusError, PRIORITIES, STATES, type Activity, type Item } from '../core/schema.ts';
import { isSelf, need, resolveActor, type Permission } from '../core/access.ts';
import { resume, scoped } from '../core/resume.ts';
import { NexusService, type Actor, type Index } from '../core/service.ts';
import { FsPort, readConfig } from './fs-port.ts';
import { PresenceFile } from './presence.ts';

function fail(message: string): never {
  process.stderr.write(`graph-nexus-mcp: ${message}\n`);
  process.exit(1);
}

const args = process.argv.slice(2);
const option = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const vault = option('--vault') ?? process.env.GRAPH_NEXUS_VAULT ?? fail('informe --vault <caminho do cofre>.');
const configDir = option('--config-dir') ?? '.obsidian';
const readOnly = args.includes('--read-only');
// Só por variável de ambiente: argumento de processo fica visível a outros programas.
const token = (process.env.GRAPH_NEXUS_TOKEN ?? '').trim();
if (!(await stat(vault).catch(() => null))?.isDirectory()) fail(`cofre não encontrado: ${vault}`);

const config = () => readConfig(vault, configDir);
const port = new FsPort(vault, config);
const service = new NexusService(port, config);
const presence = new PresenceFile(vault, configDir);
const server = new McpServer(
  { name: 'graph-nexus', version: '0.4.0' },
  { instructions: 'Para começar ou continuar, chame retomar_trabalho (orientação: projeto, atividade, restrições, instruções e próxima ação). Depois iniciar_trabalho; ao parar, registrar_checkpoint (liberar: true para entregar). Detalhe só se precisar: obter_contexto nivel normal para executar; completo, consultar_item e consultar_conhecimento para investigar. Tarefa única, pequena e sem continuidade não precisa do Nexus.' },
);

type Shape = Record<string, z.ZodType>;
function tool<S extends Shape>(
  name: string,
  kind: 'read' | 'write',
  description: string,
  shape: S,
  handler: (input: z.infer<z.ZodObject<S>>, actor: Actor) => Promise<unknown>,
  permission?: Permission,
) {
  if (kind === 'write' && readOnly) return;
  server.registerTool(
    name,
    {
      description,
      inputSchema: shape as Shape,
      annotations: { readOnlyHint: kind === 'read', destructiveHint: false, openWorldHint: false },
    },
    async (input: Record<string, unknown>) => {
      try {
        const cfg = await config();
        const access = cfg.agentAccess;
        if (access === 'off') {
          throw new NexusError('NEGADO', 'Acesso de agentes desligado (ou plugin ainda não configurado neste cofre).');
        }
        if (kind === 'write' && access !== 'write') {
          throw new NexusError('NEGADO', 'Acesso somente leitura. O usuário pode liberar escrita nas configurações do Graph Nexus.');
        }
        const actor = await resolveActor(cfg, token, server.server.getClientVersion()?.name ?? 'agente');
        if (permission) need(actor, permission);
        const result = await handler(input as z.infer<z.ZodObject<S>>, actor);
        // Presença só depois de autorizado.
        presence.touch({ nome: actor.name, ultima_ferramenta: name, acesso: readOnly ? 'read' : access, verificado: !!actor.agent });
        if (typeof input.projeto === 'string') presence.touch({ projeto: input.projeto });
        const out = typeof result === 'string' ? result : JSON.stringify(result);
        return { content: [{ type: 'text' as const, text: out }] };
      } catch (e) {
        const code = e instanceof NexusError ? e.code : 'ERRO';
        return { isError: true, content: [{ type: 'text' as const, text: `${code}: ${(e as Error).message}` }] };
      }
    },
  );
}

const id = z.string().min(1).max(60);
const txt = z.string().max(4000);
const items = z.array(z.string().max(500)).max(40);
const estado = z.enum(STATES);
const prioridade = z.enum(PRIORITIES);

const view = async (actor: Actor) => scoped(await service.load(), actor);
const brief = ({ body, path, ...rest }: Item) => rest;
function find(index: Index, itemId: string): Item {
  const item =
    index.projects.get(itemId) ??
    index.activities.get(itemId) ??
    index.checkpoints.find((c) => c.id === itemId) ??
    index.decisions.find((d) => d.id === itemId) ??
    index.instructions.find((d) => d.id === itemId) ??
    index.proposals.find((d) => d.id === itemId);
  if (!item) throw new NexusError('NAO_ENCONTRADO', `Item "${itemId}" não encontrado.`);
  return item;
}

tool(
  'retomar_trabalho',
  'read',
  'COMECE AQUI. Numa chamada: projeto, atividade prioritária, restrições, instruções, último checkpoint, decisões e próxima ação.',
  { projeto: id.optional() },
  async (i, actor) => {
    const lido = new Date(); // antes de ler: o que mudar durante a leitura aparece no próximo "desde"
    const { projetoAtual } = await config();
    const out = resume(await service.load(), actor, i.projeto, lido, projetoAtual);
    if ('projeto' in out) presence.touch({ projeto: out.projeto.id });
    return out;
  },
  'contexto',
);

tool('listar_projetos', 'read', 'Lista os projetos acompanhados (resumo).', { estado: estado.optional() }, async (i, actor) => {
  const index = await view(actor);
  return {
    projetos: [...index.projects.values()]
      .filter((p) => !p.arquivado && (!i.estado || p.estado === i.estado))
      .map((p) => ({ id: p.id, nome: p.nome, estado: p.estado, prioridade: p.prioridade, proxima_acao: p.proxima_acao, atualizado: p.atualizado })),
    avisos: index.warnings.slice(0, 20),
  };
}, 'projetos');

tool('consultar_projeto', 'read', 'Dados de um projeto, com revisão.', { projeto: id }, async (i, actor) => {
  const index = await view(actor);
  const p = index.projects.get(i.projeto);
  if (!p) throw new NexusError('NAO_ENCONTRADO', `Projeto "${i.projeto}" não encontrado.`);
  return brief(p);
}, 'projetos');

tool(
  'listar_atividades',
  'read',
  'Lista atividades (sem arquivadas), opcionalmente por projeto, estado, responsável ou alteradas desde uma data ISO.',
  { projeto: id.optional(), estado: estado.optional(), incluir_concluidas: z.boolean().optional(), responsavel: txt.optional(), desde: txt.optional(), limite: z.number().int().min(1).max(200).optional() },
  async (i, actor) => {
    const index = await view(actor);
    const all = [...index.activities.values()]
      .filter((a) => index.projects.has(a.projeto))
      .filter((a) => !a.arquivado && (!i.projeto || a.projeto === i.projeto) && (!i.estado || a.estado === i.estado))
      .filter((a) => (!i.responsavel || a.responsavel.toLowerCase() === i.responsavel.toLowerCase()) && (!i.desde || a.atualizado > i.desde))
      .sort((a, b) => (a.ordem ?? 1e9) - (b.ordem ?? 1e9))
      .filter((a) => i.estado || i.incluir_concluidas || a.estado !== 'concluido')
      .map((a) => ({
        id: a.id,
        projeto: a.projeto,
        titulo: a.titulo,
        estado: a.estado,
        prioridade: a.prioridade,
        responsavel: a.responsavel || undefined,
        impedimentos: blockReasons(a, index.activities),
        revisao: a.rev,
      }));
    const max = i.limite ?? 30;
    return all.length > max ? { atividades: all.slice(0, max), omitidas: all.length - max } : all;
  },
  'projetos',
);

tool('consultar_item', 'read', 'Detalhe completo de um item (projeto, atividade, checkpoint, decisão, instrução ou proposta).', { id }, async (i, actor) => {
  const index = await view(actor);
  const item = find(index, i.id);
  if (item.kind === 'atividade' && !index.projects.has(item.projeto)) throw new NexusError('NAO_ENCONTRADO', `Item "${i.id}" não encontrado.`);
  const extra = item.kind === 'atividade' ? { operacao: operation(item, new Date()).texto } : {};
  return { ...brief(item), ...extra, nota: item.path, corpo: item.body.slice(0, 6000) };
}, 'contexto');

tool(
  'obter_contexto',
  'read',
  'Resumo compacto para retomar um projeto ou atividade. Comece pelo nível minimo ou normal.',
  {
    projeto: id,
    atividade: id.optional(),
    nivel: z.enum(LEVELS).optional(),
    formato: z.enum(['markdown', 'json']).optional(),
    incluir: z.array(z.enum(SECTIONS)).optional().describe('Somente estas seções (além do essencial).'),
  },
  async (i, actor) => {
    const ctx = buildContext(await view(actor), { projectId: i.projeto, activityId: i.atividade, level: i.nivel, incluir: i.incluir });
    return i.formato === 'json' ? ctx : toMarkdown(ctx);
  },
  'contexto',
);

tool('consultar_dependencias', 'read', 'Dependências, dependentes e impedimentos de uma atividade.', { atividade: id }, async (i, actor) => {
  const index = await view(actor);
  const a = index.activities.get(i.atividade);
  if (!a || !index.projects.has(a.projeto)) throw new NexusError('NAO_ENCONTRADO', `Atividade "${i.atividade}" não encontrada.`);
  return {
    depende_de: dependencies(a, index.activities),
    dependentes: dependents(a.id, index.activities).map((d) => ({ id: d.id, titulo: d.titulo, estado: d.estado })),
    impedimentos: blockReasons(a, index.activities),
  };
}, 'projetos');

tool(
  'sugerir_prioridade',
  'read',
  'Sugere o que fazer em seguida, com motivos. Não altera nada.',
  { projeto: id.optional(), limite: z.number().int().min(1).max(20).optional() },
  async (i, actor) => {
    const index = await view(actor);
    return suggest(index.activities, index.projects, new Date(), i.projeto)
      .slice(0, i.limite ?? 5)
      .map((s) => ({ id: s.atividade.id, projeto: s.atividade.projeto, titulo: s.atividade.titulo, prioridade_efetiva: s.prioridade_efetiva, motivos: s.motivos }));
  },
  'projetos',
);

tool(
  'criar_atividade',
  'write',
  'Cria uma atividade em um projeto.',
  {
    projeto: id,
    titulo: txt,
    estado: estado.optional(),
    prioridade: prioridade.optional(),
    depende_de: items.optional(),
    resultado_esperado: txt.optional(),
    para_dia: txt.optional(),
    proxima_acao: txt.optional(),
  },
  async (i, actor) => ({ id: await service.createActivity(i, actor) }),
);

tool(
  'atualizar_atividade',
  'write',
  'Atualiza uma atividade. Exige a revisão lida. Para informar trabalho em curso, envie operacao_evidencia (vale 15 min).',
  {
    atividade: id,
    revisao_esperada: z.string(),
    titulo: txt.optional(),
    estado: estado.optional(),
    prioridade: prioridade.optional(),
    depende_de: items.optional(),
    resultado_esperado: txt.optional(),
    para_dia: txt.optional(),
    proxima_acao: txt.optional(),
    motivo_bloqueio: txt.optional(),
    descricao: txt.optional(),
    responsavel: txt.optional(),
    evidencias: items.optional().describe('Lista completa de evidências da atividade.'),
    nota: txt.optional().describe('Atualização de progresso; vai só para o histórico.'),
    operacao_evidencia: txt.optional().describe('Evidência atual e verificável; vazio encerra o sinal.'),
  },
  async (i, actor) => {
    const { atividade, revisao_esperada, nota, ...patch } = i;
    const signal =
      patch.operacao_evidencia === undefined
        ? {}
        : {
            operacao_por: patch.operacao_evidencia ? actor.name : '',
            operacao_sinal_em: patch.operacao_evidencia ? new Date().toISOString() : '',
            operacao_sessao: patch.operacao_evidencia ? presence.data.sessao : '',
          };
    await service.updateActivity(atividade, { ...patch, ...signal }, revisao_esperada, actor);
    const index = await service.load();
    const next = index.activities.get(atividade)!;
    presence.touch({ atividade, projeto: next.projeto });
    const project = index.projects.get(next.projeto);
    const logged = nota && project ? await service.record(project, 'nota', atividade, nota, actor) : undefined;
    return { ok: true, revisao: next.rev, ...(logged === false ? { historico: false } : {}) };
  },
);

tool(
  'registrar_checkpoint',
  'write',
  'Registra o que foi pedido, feito e validado. Com revisao_esperada, também aplica estado e próxima ação ao item.',
  {
    projeto: id,
    atividade: id.optional(),
    estado,
    solicitado: txt,
    executado: items.optional(),
    evidencias: items.optional(),
    pendencias: items.optional(),
    proxima_acao: txt.optional(),
    motivo_bloqueio: txt.optional(),
    arquivos: items.optional(),
    testes: items.optional(),
    limitacoes: items.optional(),
    revisao_esperada: z.string().optional(),
    liberar: z.boolean().optional().describe('Entrega a atividade: tira você como responsável para outro agente continuar. Exige revisao_esperada.'),
  },
  async (i, actor) => {
    const { revisao_esperada, liberar, ...input } = i;
    if (liberar && !revisao_esperada) throw new NexusError('INVALIDO', 'Para liberar, envie revisao_esperada.');
    const r = await service.createCheckpoint(input, actor, revisao_esperada ? { revisao_esperada, liberar } : undefined);
    return r.erro ? { ...r, parcial: true } : r;
  },
);

tool(
  'registrar_decisao',
  'write',
  'Registra uma decisão tomada no projeto.',
  { projeto: id, atividade: id.optional(), titulo: txt, decisao: txt, motivo: txt.optional() },
  async (i, actor) => ({ id: await service.createDecision(i, actor) }),
);

tool(
  'consultar_novidades',
  'read',
  'Instruções do usuário pendentes para você, propostas resolvidas e atividades alteradas. Consulte no início e entre etapas: nada é enviado sozinho.',
  { projeto: id.optional(), desde: txt.optional() },
  async (i, actor) => {
    const lido = new Date().toISOString();
    const index = await view(actor);
    const inProject = (x: { projeto: string }) => !i.projeto || x.projeto === i.projeto;
    const mine = (para: string) => !para || isSelf(para, actor);
    const since = (v: string) => !i.desde || v > i.desde;
    const omitidos: string[] = [];
    const take = <T>(list: T[], n: number, name: string): T[] => {
      if (list.length > n) omitidos.push(`${list.length - n} em ${name}: chame de novo com o mesmo "desde" após tratar, ou use obter_contexto completo`);
      return list.slice(0, n);
    };
    return {
      omitidos,
      consultado_em: lido,
      instrucoes: index.instructions
        .filter((x) => inProject(x) && mine(x.para) && x.situacao !== 'aplicada' && x.situacao !== 'recusada')
        .map((x) => ({ id: x.id, projeto: x.projeto, atividade: x.atividade || undefined, tipo: x.tipo, texto: x.texto, situacao: x.situacao, revisao: x.rev })),
      propostas: take(index.proposals
        .filter((x) => inProject(x) && x.situacao !== 'pendente' && isSelf(x.por, actor) && since(x.atualizado)), 50, 'propostas')
        .map((x) => ({ id: x.id, alvo: x.alvo, situacao: x.situacao })),
      checkpoints: i.desde
        ? take(index.checkpoints.filter((x) => inProject(x) && x.criado_em > i.desde!), 30, 'checkpoints').map((x) => ({ id: x.id, projeto: x.projeto, por: x.por, estado: x.estado.slice(0, 120) }))
        : undefined,
      decisoes: i.desde
        ? take(index.decisions.filter((x) => inProject(x) && x.criado_em > i.desde!), 30, 'decisoes').map((x) => ({ id: x.id, projeto: x.projeto, titulo: x.titulo, situacao: x.situacao }))
        : undefined,
      projetos_alterados: i.desde
        ? [...index.projects.values()].filter((x) => inProject({ projeto: x.id }) && x.atualizado > i.desde!).map((x) => ({ id: x.id, nome: x.nome, revisao: x.rev }))
        : undefined,
      alteradas: [...index.activities.values()]
        .filter((a: Activity) => index.projects.has(a.projeto) && inProject(a) && i.desde && a.atualizado > i.desde)
        .map((a) => ({ id: a.id, titulo: a.titulo, estado: a.estado, prioridade: a.prioridade, revisao: a.rev })),
    };
  },
  'contexto',
);

const optionalFile = (...parts: string[]) => readFile(join(vault, configDir, ...parts), 'utf8').catch(() => null);

tool(
  'consultar_conhecimento',
  'read',
  'Notas que o usuário associou ao projeto e os links delas, indicando os criados pelo Graph Connect.',
  { projeto: id, nota: txt.optional().describe('Caminho de uma nota associada, para ler um trecho dela.') },
  async (i, actor) => {
    const index = await view(actor);
    const p = index.projects.get(i.projeto);
    if (!p) throw new NexusError('NAO_ENCONTRADO', `Projeto "${i.projeto}" não encontrado.`);
    const connect = connectStatus(await optionalFile('plugins', 'graph-connect', 'manifest.json'), await optionalFile('community-plugins.json'));
    const linked = p.notas_relacionadas.map(notePath);
    if (i.nota) {
      const path = notePath(i.nota);
      if (!linked.includes(path)) throw new NexusError('NEGADO', 'Só é possível ler notas que o usuário associou ao projeto.');
      const content = await port.readLinked(path);
      if (content === null) throw new NexusError('NAO_ENCONTRADO', 'Nota associada não encontrada.');
      return { nota: path, trecho: content.slice(0, 2000), cortada: content.length > 2000 };
    }
    const notas: Knowledge[] = [];
    for (const link of p.notas_relacionadas.slice(0, 10)) {
      const path = notePath(link);
      const content = await port.readLinked(path);
      const rel = content === null ? [] : relations(content, connect.suporte === 'suportado').slice(0, 10);
      const fromConnect = rel.some((r) => r.origem === 'connect');
      notas.push({
        tipo: 'nota',
        id: path,
        titulo: path.split('/').pop()!.replace(/\.md$/, ''),
        origem: {
          ferramenta: fromConnect ? 'graph-connect' : 'obsidian',
          versao: fromConnect ? connect.versao : '',
          caminho: path,
          revisao: content === null ? '' : revision(content),
        },
        relacoes: rel,
        situacao: content === null ? 'ausente' : 'ok',
      });
    }
    const omitidos = p.notas_relacionadas.length - notas.length;
    return { formato: INTEROP_FORMAT, graph_connect: connect, notas, ...(omitidos > 0 ? { omitidos } : {}) };
  },
  'contexto',
);

tool(
  'iniciar_trabalho',
  'write',
  'Assume uma atividade, marca em andamento com evidência.',
  { atividade: id, objetivo: txt, evidencia: z.string().min(1).max(500).describe('O que você está fazendo agora, verificável.'), retomar: z.boolean().optional().describe('Assumir de uma sessão anterior sua.'), com_contexto: z.boolean().optional().describe('true só se você não chamou retomar_trabalho.') },
  async (i, actor) => {
    if (i.com_contexto) need(actor, 'contexto'); // antes de escrever
    let index = await view(actor);
    const a = index.activities.get(i.atividade);
    if (!a || a.arquivado || !index.projects.has(a.projeto)) throw new NexusError('NAO_ENCONTRADO', `Atividade "${i.atividade}" não encontrada.`);
    if (a.responsavel && !isSelf(a.responsavel, actor)) throw new NexusError('NEGADO', `A atividade é de ${a.responsavel}.`);
    const live = operation(a, new Date()).status === 'informada';
    const same = i.retomar && !!actor.agent && isSelf(a.operacao_por, actor);
    if (live && !same && a.operacao_sessao && a.operacao_sessao !== presence.data.sessao) {
      throw new NexusError('CONFLITO', `Outra sessão (${a.operacao_por}) informou trabalho nesta atividade há pouco.${actor.agent && isSelf(a.operacao_por, actor) ? ' Se é uma sessão sua anterior, envie retomar: true.' : ''}`);
    }
    await service.updateActivity(
      a.id,
      {
        estado: 'em-andamento',
        responsavel: a.responsavel || actor.name,
        operacao_por: actor.name,
        operacao_sinal_em: new Date().toISOString(),
        operacao_evidencia: i.evidencia,
        operacao_sessao: presence.data.sessao,
      },
      a.rev,
      actor,
    );
    presence.touch({ atividade: a.id, projeto: a.projeto, objetivo: i.objetivo });
    index = await view(actor);
    if (!i.com_contexto) {
      // Instrução que chegou entre retomar e iniciar não se perde.
      const novas = index.instructions.filter((x) => x.projeto === a.projeto && (!x.atividade || x.atividade === a.id) && x.situacao !== 'aplicada' && x.situacao !== 'recusada' && (!x.para || isSelf(x.para, actor))).map((x) => x.id);
      return { revisao: index.activities.get(a.id)!.rev, instrucoes_pendentes: novas.length ? novas : undefined };
    }
    return {
      revisao: index.activities.get(a.id)!.rev,
      contexto: toMarkdown(buildContext(index, { projectId: a.projeto, activityId: a.id, level: 'minimo' })),
    };
  },
  'progresso',
);

tool(
  'responder_instrucao',
  'write',
  'Informa o que fez com uma instrução: recebida, em-analise, aceita, recusada ou aplicada.',
  { id, situacao: z.enum(['recebida', 'em-analise', 'aceita', 'recusada', 'aplicada']), resposta: txt.optional(), revisao_esperada: z.string() },
  async (i, actor) => {
    await service.respondInstruction(i.id, i.situacao, i.resposta ?? '', i.revisao_esperada, actor);
    return { ok: true, revisao: (await service.load()).instructions.find((x) => x.id === i.id)!.rev };
  },
);

tool(
  'propor_alteracao',
  'write',
  'Propõe mudança em projeto ou atividade para o usuário aprovar. Nada muda até a aprovação.',
  { alvo: id, mudanca: z.record(z.string(), z.unknown()).describe('Campos e novos valores.'), motivo: txt },
  async (i, actor) => ({ id: await service.createProposal(i, actor), situacao: 'pendente' }),
);

await server.connect(new StdioServerTransport());
process.stdin.on('end', () => {
  presence.close();
  process.exit(0);
});
