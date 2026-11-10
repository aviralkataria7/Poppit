// Local development: starts everything the app needs, with labelled output.
//   web      Next.js (http://localhost:3000)
//   inngest  Inngest dev server (http://localhost:8288): schedules and delivers agent tasks
//   worker   the agent worker: runs the agents (restarts when its code changes)
// Without the dev server and the worker, tasks stay "Up next" forever. Ctrl+C stops all three.

import { spawn } from 'node:child_process';

const processes = [
  { name: 'web', color: 36, cmd: 'npx', args: ['next', 'dev'] },
  { name: 'inngest', color: 35, cmd: 'npx', args: ['--yes', 'inngest-cli@latest', 'dev', '--no-discovery'] },
  // Give the dev server a moment to start before the worker connects to it.
  { name: 'worker', color: 33, cmd: 'npx', args: ['tsx', 'watch', '--env-file=.env', '--conditions=react-server', 'worker/index.ts'], delayMs: 4000 },
];

const children = [];
let stopping = false;

function prefix(name, color, chunk) {
  const label = `\x1b[${color}m[${name.padEnd(7)}]\x1b[0m `;
  return chunk
    .toString()
    .split('\n')
    .filter((line, i, all) => line || i < all.length - 1)
    .map((line) => label + line)
    .join('\n') + '\n';
}

function start({ name, color, cmd, args }) {
  const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, FORCE_COLOR: '1' } });
  child.stdout.on('data', (d) => process.stdout.write(prefix(name, color, d)));
  child.stderr.on('data', (d) => process.stderr.write(prefix(name, color, d)));
  child.on('exit', (code) => {
    if (stopping) return;
    process.stderr.write(prefix(name, color, `exited with code ${code}; stopping the others.`));
    stopAll(code ?? 1);
  });
  children.push(child);
}

function stopAll(code = 0) {
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
  setTimeout(() => process.exit(code), 500);
}

process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));

for (const p of processes) setTimeout(() => !stopping && start(p), p.delayMs ?? 0);
