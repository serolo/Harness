import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const kind = process.argv[2];
const clean =
  process.env.ELECTRON_RUN_AS_NODE === undefined &&
  process.execPath !== process.env.NODE;

if (
  ![
    'pty-command',
    'mcp-launcher',
    'claude-hook',
    'grandchild',
    'helper-hold',
    'destination',
    'hold-destination',
  ].includes(kind ?? '')
) {
  process.exit(64);
}

if (kind === 'destination') {
  process.stdout.write(
    JSON.stringify({
      clean:
        clean &&
        process.env.HARNESS_PTY_COMMAND_CONFIG === undefined &&
        process.env.HARNESS_MCP_LAUNCH_CONFIG === undefined &&
        process.env.HARNESS_AGENT_STDOUT === undefined &&
        process.env.HARNESS_AGENT_STDERR === undefined,
      destination: process.argv[3],
      pid: process.pid,
    }),
  );
} else if (kind === 'hold-destination') {
  process.stdout.write(JSON.stringify({ clean, pid: process.pid }));
  setInterval(() => {}, 1_000);
} else if (kind === 'helper-hold') {
  const child = spawn(
    process.execPath,
    ['--eval', 'setInterval(() => {}, 1000)'],
    {
      env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
      stdio: 'ignore',
    },
  );
  if (!child.pid) process.exit(70);
  process.stdout.write(JSON.stringify({ clean, childPid: child.pid }));
  setInterval(() => {}, 1_000);
} else if (kind === 'mcp-launcher') {
  const child = spawn(
    process.execPath,
    [fileURLToPath(import.meta.url), 'grandchild'],
    {
      env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
      stdio: 'ignore',
    },
  );
  child.once('exit', (code) => {
    if (code !== 0 || !child.pid) process.exit(70);
    process.stdout.write(JSON.stringify({ clean, childPid: child.pid }));
  });
} else if (kind === 'grandchild') {
  setTimeout(() => process.exit(0), 25);
} else {
  process.stdout.write(JSON.stringify({ clean }));
}
