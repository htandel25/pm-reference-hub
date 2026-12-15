import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, PM_HUB_VERSION } from './server.js';
import { Store } from './store.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PORT = 4823;

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.once('listening', () => s.close(() => resolve(true)));
    s.listen(port, '127.0.0.1');
  });
}

/** The URL of a PM Hub already running on this computer, if any (checks the first few ports). */
export async function findRunningPmHub(startPort = DEFAULT_PORT): Promise<string | undefined> {
  for (let port = startPort; port < startPort + 5; port++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1500) });
      const body = (await res.json()) as { app?: string };
      if (body.app === 'pm-hub') return `http://127.0.0.1:${port}/`;
    } catch {
      // nothing there, or not PM Hub
    }
  }
  return undefined;
}

/** Start PM Hub. Exported so a desktop shell can call it and load the returned URL in a window. */
export async function startPmHub(opts: { port?: number; dataDir?: string; webDir?: string } = {}): Promise<{ url: string; close: () => void }> {
  const store = new Store(opts.dataDir);
  let port = opts.port ?? Number(process.env.PM_HUB_PORT || DEFAULT_PORT);
  for (let i = 0; i < 20 && !(await portFree(port)); i++) port++;
  const webDir = opts.webDir ?? path.resolve(here, '..', 'web');
  const app = createServer({ store, webDir, port });
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(port, '127.0.0.1', () => resolve(s));
  });
  server.requestTimeout = 0; // chats and clones stream for a long time
  const url = `http://127.0.0.1:${port}/`;
  return { url, close: () => server.close() };
}

function argValue(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntry) {
  // --log <file>: append output to a file (used by the installed launcher, which has no console window)
  const logFile = argValue('--log');
  if (logFile) {
    const out = fs.createWriteStream(logFile, { flags: 'a' });
    const write = (chunk: unknown) => out.write(`${new Date().toISOString()} ${String(chunk).trimEnd()}\n`);
    console.log = (...a: unknown[]) => write(a.join(' '));
    console.error = (...a: unknown[]) => write(a.join(' '));
    process.on('uncaughtException', (err) => write(`uncaught: ${err.stack ?? err}`));
  }
  const open = async (url: string) => {
    const { default: openUrl } = await import('open');
    await openUrl(url).catch(() => {});
  };

  // Started from a shortcut while PM Hub is already running: just show it.
  const running = process.argv.includes('--open') && !process.env.PM_HUB_PORT ? await findRunningPmHub() : undefined;
  if (running) {
    console.log(`PM Hub is already running at ${running}; opening it.`);
    await open(running);
    process.exit(0);
  }

  const { url } = await startPmHub();
  console.log(`\n  PM Hub ${PM_HUB_VERSION} is running at ${url}\n  Keep this window open while you use it. Press Ctrl+C to stop.\n`);
  if (process.argv.includes('--open')) await open(url);
}
