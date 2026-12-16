// Try a tool without Claude: node scripts/call.mjs <tool> '<json args>'  (runs the built bundle over stdio)
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
const t = new StdioClientTransport({ command: process.execPath, args: [new URL('../dist/server/index.mjs', import.meta.url).pathname.replace(/^\/(\w:)/, '$1')], stderr: 'inherit' });
const c = new Client({ name: 'cli', version: '1' });
await c.connect(t);
const r = await c.callTool({ name: process.argv[2], arguments: JSON.parse(process.argv[3] ?? '{}') }, undefined, { timeout: 600000 });
console.log(r.isError ? 'ERROR' : 'OK', r.content.map((x) => x.text ?? `[${x.type}]`).join('\n'));
await c.close();
