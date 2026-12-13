import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

const packageRoot = 'packages/provider-openai';
const harnessProject = join(packageRoot, 'ios-spike/ChatGPTOAuthSpike.xcodeproj');

// The Swift package and Xcode project have different graph origins. Compare their
// entire lock entries, not origin hashes, and reject any missing cached revision.
function pins(path) {
  const { version, pins } = JSON.parse(readFileSync(path, 'utf8'));
  if (version !== 3 || !Array.isArray(pins) || pins.length === 0) {
    throw new Error('Unsupported or empty OAuth Package.resolved');
  }
  const identities = new Set();
  for (const { identity, kind, state } of pins) {
    if (
      typeof identity !== 'string' ||
      !/^[a-z0-9][a-z0-9._-]*$/.test(identity) ||
      identities.has(identity) ||
      kind !== 'remoteSourceControl' ||
      !/^[a-f0-9]{40}$/.test(state?.revision)
    ) {
      throw new Error('Invalid or duplicate OAuth package pin');
    }
    identities.add(identity);
  }
  return pins.sort((left, right) => left.identity.localeCompare(right.identity));
}

function check() {
  const packagePins = pins(join(packageRoot, 'Package.resolved'));
  const harnessPins = pins(
    join(harnessProject, 'project.xcworkspace/xcshareddata/swiftpm/Package.resolved'),
  );
  if (JSON.stringify(harnessPins) !== JSON.stringify(packagePins)) {
    throw new Error('OAuth package and simulator Package.resolved pins differ');
  }

  const sourcePackages = process.argv[2];
  if (!sourcePackages) return;
  for (const { identity, state } of harnessPins) {
    const checkout = join(sourcePackages, 'checkouts', identity);
    const git = (...args) =>
      execFileSync('git', ['-C', checkout, 'rev-parse', ...args], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    if (realpathSync(git('--show-toplevel')) !== realpathSync(checkout)) {
      throw new Error(`Not an OAuth checkout: ${identity}`);
    }
    const revision = git('--verify', 'HEAD');
    if (revision !== state.revision) {
      throw new Error(`OAuth checkout does not match Package.resolved: ${identity}`);
    }
  }
}

try {
  check();
} catch (error) {
  console.error(`OAuth harness package preflight failed: ${error.message}`);
  process.exitCode = 1;
}
