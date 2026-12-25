import { build } from 'esbuild';
const common = { bundle: true, platform: 'node', format: 'cjs', external: ['electron'], target: 'node22' };
await build({ ...common, entryPoints: ['apps/desktop/src/main.ts'], outfile: 'dist/desktop/main.cjs' });
await build({ ...common, entryPoints: ['apps/desktop/src/preload.ts'], outfile: 'dist/desktop/preload.cjs' });
