// Gera o pacote do plugin (dist/graph-nexus) e o servidor MCP em arquivo único (dist/mcp).
import { copyFile, mkdir } from 'node:fs/promises';
import { build } from 'esbuild';

const common = { bundle: true, format: 'cjs', target: 'es2022', logLevel: 'warning', legalComments: 'none' };

await mkdir('dist/graph-nexus', { recursive: true });
await build({
  ...common,
  entryPoints: ['src/plugin/main.ts'],
  outfile: 'dist/graph-nexus/main.js',
  platform: 'browser',
  external: ['obsidian', 'electron'],
});
await build({
  ...common,
  entryPoints: ['src/mcp/server.ts'],
  outfile: 'dist/mcp/graph-nexus-mcp.mjs',
  platform: 'node',
  format: 'esm',
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
});
for (const f of ['manifest.json', 'styles.css']) await copyFile(f, `dist/graph-nexus/${f}`);
console.log('build ok: dist/graph-nexus + dist/mcp/graph-nexus-mcp.mjs');
