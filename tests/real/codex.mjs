// Roda o Codex CLI real, sem a configuração do usuário, ligado ao servidor MCP do Nexus.
// uso: node tests/real/codex.mjs <cofre> <pasta-de-trabalho> <arquivo-com-token> <arquivo-do-pedido> <saida.jsonl>
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [vault, work, tokenFile, promptFile, out] = process.argv.slice(2).map((p) => resolve(p));
const root = join(process.env.LOCALAPPDATA, 'OpenAI', 'Codex', 'bin');
const exe = process.env.CODEX_EXE ?? readdirSync(root).map((d) => join(root, d, 'codex.exe')).filter(existsSync).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
const server = process.env.GN_SERVER ?? fileURLToPath(new URL('../../dist/mcp/graph-nexus-mcp.mjs', import.meta.url));
const q = (v) => JSON.stringify(v.replace(/\\/g, '/'));
const args = [
  'exec', '--json', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check',
  '-s', 'workspace-write', '-C', work,
  '-c', 'model_reasoning_effort="low"',
  // Mesmo modo de sandbox do Windows que o usuário configurou; sem ele, o exec não roda comandos.
  '-c', 'windows.sandbox="elevated"',
  ...(process.env.GN_SEM_NEXUS ? [] : [
    '-c', `mcp_servers.nexus.command=${q(process.execPath)}`,
    '-c', `mcp_servers.nexus.args=[${q(server)},"--vault",${q(vault)}]`,
    '-c', 'mcp_servers.nexus.env_vars=["GRAPH_NEXUS_TOKEN"]',
    '-c', 'mcp_servers.nexus.default_tools_approval_mode="approve"',
  ]),
  '-',
];
const env = { ...process.env, GRAPH_NEXUS_TOKEN: readFileSync(tokenFile, 'utf8').trim() };
const start = Date.now();
const child = spawn(exe, args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
const chunks = [];
let firstTool = 0;
let firstEdit = 0;
let err = '';
child.stdout.on('data', (d) => {
  chunks.push(d);
  if (!firstTool && String(d).includes('mcp_tool_call')) firstTool = Date.now() - start;
});
child.stdout.on('data', (d) => {
  if (!firstEdit && String(d).includes('file_change')) firstEdit = Date.now() - start;
});
child.stderr.on('data', (d) => (err += d));
const timer = setTimeout(() => child.kill(), 420000);
child.stdin.end(readFileSync(promptFile, 'utf8'));
child.on('close', (rc) => {
  clearTimeout(timer);
  const text = Buffer.concat(chunks).toString('utf8');
  writeFileSync(out, text);
  const events = text.split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
  const items = events.filter((e) => e.type === 'item.completed').map((e) => e.item);
  const calls = items.filter((i) => i.type === 'mcp_tool_call');
  const summary = {
    rc,
    segundos: Math.round((Date.now() - start) / 1000),
    segundos_ate_primeira_chamada: Math.round(firstTool / 1000),
    segundos_ate_primeira_edicao: Math.round(firstEdit / 1000),
    chamadas_nexus: calls.map((c) => `${c.tool}${c.status === 'completed' ? '' : `:${c.status}`}`),
    caracteres_recebidos_do_nexus: calls.reduce((n, c) => n + JSON.stringify(c.result ?? c.error ?? '').length, 0),
    // Idas ao modelo: cada execução de ferramenta encerra uma; mais a resposta final.
    idas: items.filter((i) => i.type === 'tool_call').length + 1,
    chars_de_comandos: items.filter((i) => i.type === 'command_execution').reduce((n, i) => n + String(i.aggregated_output ?? '').length, 0),
    comandos: items.filter((i) => i.type === 'command_execution').length,
    uso: events.findLast((e) => e.type === 'turn.completed')?.usage,
    resposta: items.findLast((i) => i.type === 'agent_message')?.text,
    erro: rc ? err.slice(-800) : undefined,
  };
  writeFileSync(out.replace(/\.jsonl$/, '.resumo.json'), JSON.stringify(summary, null, 1));
  console.log(JSON.stringify(summary, null, 1));
});
