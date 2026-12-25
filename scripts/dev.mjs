// Vite dev server + Electron pointed at it.
import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import electron from 'electron';

await import('./build-desktop.mjs');
const server = await createServer({ configFile: 'vite.config.ts' });
await server.listen();
const child = spawn(electron, ['.'], { stdio: 'inherit', env: { ...process.env, PULSE_DEV_URL: 'http://127.0.0.1:5183' } });
child.on('exit', async (code) => { await server.close(); process.exit(code ?? 0); });
