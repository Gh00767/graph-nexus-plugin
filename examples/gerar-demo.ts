// Gera o cofre demonstrativo (dados fictícios). Uso: node examples/gerar-demo.ts [pasta-nova]
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DEFAULT_CONFIG } from '../src/core/scope.ts';
import { NexusService, type Actor } from '../src/core/service.ts';
import { localDay } from '../src/core/rules.ts';
import { FsPort } from '../src/mcp/fs-port.ts';

const target = resolve(process.argv[2] ?? join(import.meta.dirname, 'cofre-demo'));
if ((await readdir(target).catch(() => [])).length) {
  console.error(`A pasta ${target} não está vazia; nada foi alterado.`);
  process.exit(1);
}
const dir = join(target, '.obsidian', 'plugins', 'graph-nexus');
await mkdir(dir, { recursive: true });
await writeFile(join(dir, 'data.json'), JSON.stringify(DEFAULT_CONFIG, null, 2));
const config = () => DEFAULT_CONFIG;
let n = 0;
const s = new NexusService(new FsPort(target, config), config, undefined, () => `demo${String(++n).padStart(4, '0')}`);
const user: Actor = { kind: 'user', name: 'pessoa-exemplo' };

const app = await s.createProject({
  nome: 'Padaria Aurora (fictício)',
  descricao: 'Site de encomendas de uma padaria inventada.',
  objetivo: 'Receber encomendas de pães pelo site até o fim do mês.',
  estado: 'em-andamento',
  prioridade: 'alta',
  proxima_acao: 'Validar o formulário de encomenda no celular',
  restricoes: ['Sem serviços pagos', 'Funcionar em celular'],
  arquivos: ['site/index.html', 'site/encomenda.js'],
});
const a1 = await s.createActivity(
  { projeto: app, titulo: 'Desenhar o formulário', estado: 'concluido', prioridade: 'media', resultado_esperado: 'Rascunho aprovado' },
  user,
);
const a2 = await s.createActivity(
  {
    projeto: app,
    titulo: 'Implementar o formulário',
    estado: 'em-andamento',
    prioridade: 'media',
    depende_de: [a1],
    resultado_esperado: 'Encomenda enviada e confirmada na tela',
    para_dia: localDay(new Date()),
    proxima_acao: 'Testar no celular',
  },
  user,
);
await s.createActivity(
  { projeto: app, titulo: 'Publicar o site', prioridade: 'critica', depende_de: [a2], resultado_esperado: 'Endereço no ar' },
  user,
);
await s.createActivity(
  { projeto: app, titulo: 'Fotografar os produtos', estado: 'bloqueado', motivo_bloqueio: 'Câmera emprestada', prioridade: 'baixa' },
  user,
);
await s.createDecision(
  { projeto: app, titulo: 'Site estático', decisao: 'Usar HTML e JavaScript sem framework.', motivo: 'Uma página só; fácil de manter.' },
  user,
);
await s.createCheckpoint(
  {
    projeto: app,
    atividade: a2,
    estado: 'em-andamento',
    solicitado: 'Criar o formulário de encomenda',
    executado: ['Campos e validação prontos'],
    evidencias: ['Envio testado no navegador do computador'],
    pendencias: ['Testar no celular'],
    proxima_acao: 'Testar no celular',
  },
  user,
);
await s.createProject({
  nome: 'Horta de Varanda (fictício)',
  descricao: 'Registro de uma horta imaginária.',
  objetivo: 'Colher temperos o ano todo.',
  estado: 'pausado',
  prioridade: 'baixa',
  proxima_acao: 'Retomar na primavera',
});
console.log(`Cofre demonstrativo criado em ${target}`);
