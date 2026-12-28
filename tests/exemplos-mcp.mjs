// Executa as chamadas do GUIA-AGENTES num cofre de demonstração e imprime as respostas reais.
// Uso: node tests/exemplos-mcp.mjs <cofre descartável>
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const vault = resolve(process.argv[2]);
const dir = join(vault, '.obsidian', 'plugins', 'graph-nexus');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'data.json'), JSON.stringify({ agentAccess: 'write' }));
const client = new Client({ name: 'claude-code', version: '1' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(import.meta.dirname, '..', 'dist', 'mcp', 'graph-nexus-mcp.mjs'), '--vault', vault] }));
async function call(name, args) {
  const r = await client.callTool({ name, arguments: args });
  const text = r.content[0].text;
  console.log(`\n### ${name} ${JSON.stringify(args)}\n${text.length > 450 ? `${text.slice(0, 450)} …` : text}`);
  return r.isError ? null : JSON.parse(text.startsWith('{') || text.startsWith('[') ? text : 'null');
}
const prj = 'prj-demo0001';
await call('obter_contexto', { projeto: prj, nivel: 'minimo' });
await call('consultar_novidades', { projeto: prj });
await call('iniciar_trabalho', { atividade: 'atv-demo0003', objetivo: 'Testar o formulário no celular', evidencia: 'abrindo site/encomenda.js' });
await call('registrar_checkpoint', { projeto: prj, atividade: 'atv-demo0003', estado: 'em-andamento', solicitado: 'Testar no celular', executado: ['Layout conferido em 420px'], testes: ['envio simulado no navegador'], pendencias: ['testar em aparelho real'], proxima_acao: 'testar em aparelho real' });
await call('propor_alteracao', { alvo: 'atv-demo0003', mudanca: { prioridade: 'alta' }, motivo: 'bloqueia a publicação' });
await client.close();
