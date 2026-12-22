import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { affectedPaths, readEventPayload } from './check-scope.mjs';
import { listPolicyTests, loadCatalogue, selectPolicyTests } from './policy-test-inputs.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** Return every test unless the requested scope, comparison and catalogue are all usable. */
export function policyTestPlan({
  affected,
  eventName,
  payload,
  tests = listPolicyTests(),
  readCatalogue = loadCatalogue,
  runDiff,
}) {
  const full = (reason) => ({ mode: 'full', reason, tests, unaffected: [] });
  if (!affected) return full('complete-run-requested');
  const scope = affectedPaths(eventName, payload, runDiff);
  if (scope.mode !== 'affected') return full(scope.reason);
  let selected;
  try {
    selected = selectPolicyTests(tests, readCatalogue(), scope.paths);
  } catch (error) {
    return full(`catalogue-unavailable ${error.message}`);
  }
  return {
    mode: 'affected',
    reason: `${selected.always.length} unconditional, ${selected.affected.length} affected`,
    tests: [...selected.always, ...selected.affected].sort(),
    unaffected: selected.unaffected,
  };
}

function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== '--affected')) throw new Error('Use only --affected');
  const plan = policyTestPlan({
    affected: args.includes('--affected'),
    eventName: process.env.GITHUB_EVENT_NAME ?? '',
    payload: readEventPayload(),
  });
  if (!plan.tests.length) throw new Error('No policy tests were found');
  console.log(
    `Policy tests: ${plan.mode} (${plan.reason}); running ${plan.tests.length}, not affected ${plan.unaffected.length}`,
  );
  for (const test of plan.unaffected) console.log(`Not affected: ${test}`);
  const result = spawnSync(process.execPath, ['--test', ...plan.tests], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`Policy tests failed to start: ${error.message}`);
    process.exitCode = 1;
  }
}
