import assert from 'node:assert/strict';
import test from 'node:test';
import {
  WORKSPACE_UNIT_PACKAGES,
  buildPackageCommandArgs,
  computePackageWorkerPlan,
  parseRunnerArgs,
  runAllPackages,
} from '../run-unit-packages.mjs';

test('computes bounded package concurrency and Jest worker budgets from CPU count', () => {
  assert.deepEqual(computePackageWorkerPlan(1, 9, false), {
    concurrency: 1,
    jestMaxWorkers: null,
    serial: true,
  });
  assert.deepEqual(computePackageWorkerPlan(10, 9, true), {
    concurrency: 1,
    jestMaxWorkers: null,
    serial: true,
  });
  assert.deepEqual(computePackageWorkerPlan(4, 9, false), {
    concurrency: 2,
    jestMaxWorkers: 2,
    serial: false,
  });
  assert.deepEqual(computePackageWorkerPlan(10, 9, false), {
    concurrency: 5,
    jestMaxWorkers: 2,
    serial: false,
  });
});

test('forwards --runInBand in serial mode and omits --maxWorkers when explicitly overridden', () => {
  const parsed = parseRunnerArgs(['--', '--runInBand', '--verbose']);
  assert.equal(parsed.serial, true);
  assert.deepEqual(parsed.forwardedArgs, ['--runInBand', '--verbose']);

  const parallelPlan = computePackageWorkerPlan(8, 9, false);
  assert.deepEqual(buildPackageCommandArgs('@orot/domain', parallelPlan, []), [
    '--filter',
    '@orot/domain',
    'test:unit',
    '--maxWorkers=2',
  ]);
  assert.deepEqual(buildPackageCommandArgs('@orot/domain', parallelPlan, ['--maxWorkers=4']), [
    '--filter',
    '@orot/domain',
    'test:unit',
    '--maxWorkers=4',
  ]);
  assert.deepEqual(buildPackageCommandArgs('@orot/domain', parallelPlan, ['--runInBand']), [
    '--filter',
    '@orot/domain',
    'test:unit',
    '--runInBand',
  ]);
});

test('emits buffered non-interleaved package output in fixed order and propagates failures', async () => {
  const outputs = [];
  const started = [];
  let inFlight = 0;
  let maxInFlight = 0;

  const { failed } = await runAllPackages({
    packages: ['@orot/storage', '@orot/domain', '@orot/rag'],
    argv: [],
    cpuCount: 8,
    runner: async (packageName) => {
      started.push(packageName);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      const delayMs = packageName === '@orot/storage' ? 30 : 5;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      inFlight -= 1;
      const status = packageName === '@orot/domain' ? 1 : 0;
      return {
        packageName,
        status,
        output: `Test Suites: 1 passed, 1 total\nTests: 2 passed, 2 total\n`,
      };
    },
    writeOutput: (chunk) => outputs.push(chunk),
  });

  assert.equal(failed, true);
  assert.ok(maxInFlight >= 2, `expected parallel execution, saw maxInFlight=${maxInFlight}`);
  assert.deepEqual(started, ['@orot/storage', '@orot/domain', '@orot/rag']);
  assert.equal(outputs.length, 3);
  assert.match(outputs[0], /^[\r\n]*==> @orot\/storage \(exit 0\)/);
  assert.match(outputs[1], /^[\r\n]*==> @orot\/domain \(exit 1\)/);
  assert.match(outputs[2], /^[\r\n]*==> @orot\/rag \(exit 0\)/);
  assert.equal(WORKSPACE_UNIT_PACKAGES.length, 9);
});
