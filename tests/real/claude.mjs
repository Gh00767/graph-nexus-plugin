// Roda o Claude Code real em modo não interativo, sem configurações, hooks ou memória do usuário.
// uso: node tests/real/claude.mjs <cofre> <pasta-de-trabalho> <arquivo-com-token> <arquivo-do-pedido> <saida.jsonl>
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [vault, work, tokenFile, promptFile, out] = process.argv.slice(2).map((p) => resolve(p));
const exe = process.env.CLAUDE_CODE_EXECPATH ?? 'claude';
const server = fileURLToPath(new URL('../../dist/mcp/graph-nexus-mcp.mjs', import.meta.url));
const config = out.replace(/\.jsonl$/, '.mcp.json');
writeFileSync(config, JSON.stringify({ mcpServers: { nexus: { command: process.execPath, args: [server, '--vault', vault], env: { GRAPH_NEXUS_TOKEN: '${GRAPH_NEXUS_TOKEN}' } } } }));
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDECODE$|CLAUDE_CODE_|CLAUDE_AGENT_|ANTHROPIC_)/.test(k)));
env.GRAPH_NEXUS_TOKEN = readFileSync(tokenFile, 'utf8').trim();
const args = [
  '-p', '--output-format', 'stream-json', '--verbose', '--model', 'sonnet', '--no-session-persistence',
  '--strict-mcp-config', '--mcp-config', config, '--setting-sources', 'project,local',
  '--permission-mode', 'acceptEdits', '--allowedTools', 'mcp__nexus', 'Bash(node --test*)', 'Read', 'Glob', 'Grep',
];
const start = Date.now();
const child = spawn(exe, args, { cwd: work, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
const chunks = [];
let firstTool = 0;
let err = '';
child.stdout.on('data', (d) => {
  chunks.push(d);
  if (!firstTool && String(d).includes('mcp__nexus__')) firstTool = Date.now() - start;
});
child.stderr.on('data', (d) => (err += d));
const timer = setTimeout(() => child.kill(), 420000);
child.stdin.end(readFileSync(promptFile, 'utf8'));
child.on('close', (rc) => {
  clearTimeout(timer);
  const text = Buffer.concat(chunks).toString('utf8');
  writeFileSync(out, text);
  const events = text.split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
  const blocks = events.flatMap((e) => (Array.isArray(e.message?.content) ? e.message.content : []));
  const uses = blocks.filter((b) => b.type === 'tool_use');
  const nexus = new Set(uses.filter((b) => b.name.startsWith('mcp__nexus__')).map((b) => b.id));
  const end = events.findLast((e) => e.type === 'result');
  const summary = {
    rc,
    segundos: Math.round((Date.now() - start) / 1000),
    segundos_ate_primeira_chamada: Math.round(firstTool / 1000),
    modelo: events.find((e) => e.type === 'system' && e.subtype === 'init')?.model,
    chamadas_nexus: uses.filter((b) => nexus.has(b.id)).map((b) => b.name.slice('mcp__nexus__'.length)),
    caracteres_recebidos_do_nexus: blocks.filter((b) => b.type === 'tool_result' && nexus.has(b.tool_use_id)).reduce((n, b) => n + JSON.stringify(b.content).length, 0),
    outras_ferramentas: uses.filter((b) => !nexus.has(b.id)).map((b) => b.name),
    uso: end?.usage && { entrada: end.usage.input_tokens, cache_lido: end.usage.cache_read_input_tokens, cache_escrito: end.usage.cache_creation_input_tokens, saida: end.usage.output_tokens },
    turnos: end?.num_turns,
    resposta: end?.result,
    erro: rc ? err.slice(-800) || end?.result : undefined,
  };
  writeFileSync(out.replace(/\.jsonl$/, '.resumo.json'), JSON.stringify(summary, null, 1));
  console.log(JSON.stringify(summary, null, 1));
});
