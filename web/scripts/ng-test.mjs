// Runs `ng test` with Node's native localStorage disabled. On Node 25+ the native global is
// undefined without --localstorage-file and shadows jsdom's, so the unit tests need
// --no-experimental-webstorage. Setting NODE_OPTIONS here instead of in the npm script keeps
// `npm test` working under shells without POSIX env assignment (e.g. Windows cmd.exe).
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const flag = '--no-experimental-webstorage';
const existing = process.env.NODE_OPTIONS ?? '';
const nodeOptions = existing.split(/\s+/).includes(flag) ? existing : `${flag} ${existing}`.trim();

const ngBin = createRequire(import.meta.url).resolve('@angular/cli/bin/ng.js');
const child = spawn(process.execPath, [ngBin, 'test', ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: { ...process.env, NODE_OPTIONS: nodeOptions },
});

child.on('error', (err) => {
  console.error(err);
  process.exit(1);
});
child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
  } else {
    process.exit(code ?? 1);
  }
});
