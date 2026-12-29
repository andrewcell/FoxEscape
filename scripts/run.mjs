// Development convenience for npm scripts. Production invokes the binary directly.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';

const executable = resolve(process.platform === 'win32' ? 'dist/foxescape.exe' : 'dist/foxescape');
const child = spawn(executable, process.argv.slice(2), { stdio: 'inherit', windowsHide: true });
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => child.kill(signal));
const [code] = await once(child, 'exit');
process.exitCode = code ?? 1;
