// Register the downloaded voice runtime as a plain disk image. macOS never remounts one, so it cannot stop a
// running Simulator (Apple known issue 191574717, actions/runner-images#15416).
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { matchingRuntimeImages } from './ios-simulator-runtime-mount.mjs';
import { iosTestConfig } from './ios-test-config.mjs';

const REMOVAL_ATTEMPTS = 30;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** These commands remove a runtime for every Simulator of the Mac, so only a disposable GitHub Mac may run them. */
function requireDisposableRunner(env = process.env) {
  if (env.GITHUB_ACTIONS !== 'true' || env.RUNNER_ENVIRONMENT !== 'github-hosted')
    throw new Error('Runtime registration is restricted to a GitHub-hosted runner');
}

function simctlRuntime(...args) {
  requireDisposableRunner();
  return execFileSync('xcrun', ['simctl', 'runtime', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });
}

/**
 * Replace the registration that the download made with one from its exported disk image. macOS registers the
 * runtime again until the downloaded asset is gone, and refuses the image as a duplicate until then.
 */
export async function registerRuntimeDiskImage(
  image,
  config,
  { run = simctlRuntime, exists = existsSync, wait = () => delay(10_000) } = {},
) {
  if (!config?.runtime || !config.runtimeBuild)
    throw new Error('Runtime registration requires one pinned runtime build');
  const registrations = () => matchingRuntimeImages(JSON.parse(run('list', '-j')), config);
  const assets = new Set();
  for (let attempt = 1; ; attempt++) {
    let current = registrations();
    if (current.some(({ identifier }) => !uuid.test(identifier ?? '')))
      throw new Error('A runtime registration has no exact identifier');
    for (const { path } of current) if (path) assets.add(path);
    for (const { identifier } of current) {
      try {
        run('delete', identifier);
      } catch {
        // A delete can be deferred or leave the asset. The next inventory decides.
      }
    }
    if (current.length) current = registrations();
    if (!current.length && ![...assets].some((path) => exists(path))) break;
    if (attempt === REMOVAL_ATTEMPTS)
      throw new Error('The downloaded runtime is still registered or its asset is left');
    // Apple's advice for an asset that stayed is to register it again and repeat the delete.
    if (!current.length && attempt % 3 === 0) run('scan-and-mount');
    await wait();
  }
  run('add', '--move', image);
  const result = registrations().map(({ kind, state }) => ({ kind, state }));
  console.log('IOS_TEST_RUNTIME_REGISTERED ' + JSON.stringify(result));
  if (result.length !== 1 || result[0].kind !== 'Disk Image' || result[0].state !== 'Ready')
    throw new Error('The runtime is not registered once as a ready disk image');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  requireDisposableRunner();
  if (!process.argv[2]) throw new Error('Usage: ios-test-runtime-disk-image.mjs <image>');
  await registerRuntimeDiskImage(resolve(process.argv[2]), iosTestConfig('speech'));
}
