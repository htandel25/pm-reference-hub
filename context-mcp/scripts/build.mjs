// Build the Project Context connector into one file (dist/server/index.mjs), and with --pack into a Claude
// Desktop Extension (dist/project-context.mcpb) with the official mcpb tool. The bundle needs no node_modules:
// Claude for Windows and macOS runs it with the Node.js it ships with.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(here, 'dist');
const stage = path.join(out, 'bundle');

await build({
  entryPoints: [path.join(here, 'src', 'index.ts')],
  outfile: path.join(out, 'server', 'index.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  banner: { js: "import { createRequire as __pcRequire } from 'node:module'; const require = __pcRequire(import.meta.url);" },
  legalComments: 'none',
  logLevel: 'warning',
});
console.error(`Built ${path.relative(here, path.join(out, 'server', 'index.mjs'))}`);

if (process.argv.includes('--pack')) {
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(path.join(stage, 'server'), { recursive: true });
  const manifest = JSON.parse(fs.readFileSync(path.join(here, 'manifest.json'), 'utf8'));
  manifest.version = JSON.parse(fs.readFileSync(path.join(here, 'package.json'), 'utf8')).version;
  fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2));
  fs.copyFileSync(path.join(out, 'server', 'index.mjs'), path.join(stage, 'server', 'index.mjs'));
  fs.copyFileSync(path.join(here, 'assets', 'icon.png'), path.join(stage, 'icon.png'));
  const mcpb = path.join(here, 'node_modules', '@anthropic-ai', 'mcpb', 'dist', 'cli', 'cli.js');
  const target = path.join(out, 'project-context.mcpb');
  execFileSync(process.execPath, [mcpb, 'validate', path.join(stage, 'manifest.json')], { stdio: 'inherit' });
  execFileSync(process.execPath, [mcpb, 'pack', stage, target], { stdio: 'inherit' });
  console.error(`Packed ${path.relative(here, target)}`);
}
