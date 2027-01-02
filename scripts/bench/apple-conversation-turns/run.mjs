#!/usr/bin/env node
// Measures real Apple Intelligence Conversation turns on this Mac.
// Builds the host from the shipping Swift bridge, checks the system model, then
// runs the Jest benchmark that drives the app's Conversation services.
// Exit status: 0 report written, 3 system model unavailable, 1 any other failure.
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MODEL_UNAVAILABLE_EXIT = 3;
const here = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(here, '../../..');
if (process.env.OROT_APPLE_TURN_PLAN) {
  const status = spawnSync('git', ['status', '--porcelain', '--untracked-files=normal'], {
    cwd: repositoryRoot,
    encoding: 'utf8',
  });
  if (status.status !== 0 || status.stdout.trim()) {
    process.stderr.write('The Apple comparison requires a clean tracked source revision.\n');
    process.exit(1);
  }
}
const scratch = resolve(
  process.env.OROT_APPLE_TURN_BUILD ?? join(repositoryRoot, '.cache/apple-conversation-turns'),
);
mkdirSync(scratch, { recursive: true });

const build = spawnSync(join(here, 'build-host.sh'), [scratch], {
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'inherit'],
});
if (build.status !== 0) {
  process.stderr.write('The Apple turn host did not build. macOS 27 and Xcode 27 are required.\n');
  process.exit(1);
}
const host = build.stdout.trim().split('\n').at(-1);

const availability = spawnSync(host, ['--availability'], { encoding: 'utf8' });
if (availability.status !== 0) {
  process.stderr.write(`The Apple system model is unavailable: ${availability.stdout.trim()}\n`);
  process.exit(MODEL_UNAVAILABLE_EXIT);
}

const commit = spawnSync('git', ['rev-parse', 'HEAD'], {
  cwd: repositoryRoot,
  encoding: 'utf8',
}).stdout.trim();
const mobile = join(repositoryRoot, 'apps/mobile');
// Preserve earlier baselines when the caller does not choose an output directory.
const output = process.env.OROT_APPLE_TURN_OUT || join(scratch, 'reports', String(Date.now()));
const jest = spawnSync(
  'bash',
  [
    join(repositoryRoot, 'scripts/ci/with-node-color.sh'),
    join(mobile, 'node_modules/.bin/jest'),
    '--config',
    'jest.config.js',
    '--runInBand',
    '--testMatch',
    process.env.OROT_APPLE_TURN_PLAN === 'apple-health-instructions-3928-v1'
      ? '**/appleConversationTurns/appleHealthContextInstructions.bench.ts'
      : '**/appleConversationTurns/appleConversationTurns.bench.ts',
    '--forceExit',
  ],
  {
    cwd: mobile,
    stdio: 'inherit',
    env: {
      ...process.env,
      OROT_APPLE_TURN_HOST: host,
      OROT_APPLE_TURN_COMMIT: commit,
      OROT_APPLE_TURN_OUT: output,
    },
  },
);
if (jest.status === 0) process.stdout.write(`Reports: ${resolve(mobile, output)}\n`);
process.exit(jest.status === 0 ? 0 : 1);
