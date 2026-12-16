// Add (or with --remove, take out) the Project Context connector in the Claude desktop app's config file:
// the "manual config" way, for developers who have Node.js. PMs install dist/project-context.mcpb instead,
// which runs on Claude's own Node.js. Run from this folder after `npm run pack`:
//   npm run desktop-config            add it
//   npm run desktop-config -- --remove
//   npm run desktop-config -- --config <file>   use that config file (for testing)
// A backup of the config is written next to it first. Fully quit and reopen Claude afterwards.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = path.join(here, 'dist', 'server', 'index.mjs');
const args = process.argv.slice(2);
const remove = args.includes('--remove');
const given = args.includes('--config') ? args[args.indexOf('--config') + 1] : undefined;

/** Where Claude keeps claude_desktop_config.json. It moved between versions, so look in every known place. */
function candidates() {
  const home = os.homedir();
  if (process.platform === 'darwin') return [path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')];
  if (process.platform !== 'win32') return [path.join(home, '.config', 'Claude', 'claude_desktop_config.json')];
  const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const roaming = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const out = [];
  const within = (dir, pattern, sub) => {
    try {
      for (const d of fs.readdirSync(dir)) if (pattern.test(d)) out.push(path.join(dir, d, ...sub));
    } catch {
      /* not there */
    }
  };
  within(path.join(local, 'Claude-Data'), /^claude_/i, ['claude_desktop_config.json']); // Microsoft Store app, newer
  within(path.join(local, 'Packages'), /^Claude_/i, ['LocalCache', 'Roaming', 'Claude', 'claude_desktop_config.json']); // Store app, older
  out.push(path.join(roaming, 'Claude', 'claude_desktop_config.json')); // installer from claude.ai
  return out;
}

const file = given ?? candidates().find((f) => fs.existsSync(f));
if (!file) {
  console.error('Could not find Claude\'s config file. In Claude open Settings > Developer > Edit Config, save it once, then run this again.');
  process.exit(1);
}
if (!remove && !fs.existsSync(server)) {
  console.error(`${server} is missing: run "npm run pack" first.`);
  process.exit(1);
}
let config = {};
if (fs.existsSync(file)) {
  try {
    config = JSON.parse(fs.readFileSync(file, 'utf8') || '{}');
  } catch {
    console.error(`${file} is not valid JSON; fix it (Settings > Developer > Edit Config) and run this again.`);
    process.exit(1);
  }
  fs.copyFileSync(file, `${file}.before-project-context.bak`);
}
config.mcpServers ??= {};
if (remove) delete config.mcpServers['project-context'];
else config.mcpServers['project-context'] = { command: 'node', args: [server] };
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
console.log(`${remove ? 'Removed Project Context from' : 'Added Project Context to'} ${file}`);
console.log('Fully quit Claude (system tray / menu bar: Quit) and open it again.');
