import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';

// Schedule the heaviest packages first so multi-core runs minimize tail latency,
// while preserving deterministic buffered output per package for require-jest-summary.mjs.
export const WORKSPACE_UNIT_PACKAGES = [
  '@orot/storage',
  '@orot/domain',
  '@orot/agent-runtime',
  '@orot/agent-memory',
  '@orot/rag',
  '@orot/provider-openai',
  '@orot/provider-apple',
  '@orot/model-runtime',
  '@orot/eval',
];

export function parseRunnerArgs(argv) {
  const forwardedArgs = [];
  let serial = false;
  for (const arg of argv) {
    if (arg === '--') continue;
    if (arg === '--runInBand' || arg === '-i') {
      serial = true;
    }
    forwardedArgs.push(arg);
  }
  return { serial, forwardedArgs };
}

export function computePackageWorkerPlan(cpuCount, packageCount, serial = false) {
  const safeCpus = Math.max(1, Number.isFinite(cpuCount) ? Math.floor(cpuCount) : 1);
  const safePackages = Math.max(1, Number.isFinite(packageCount) ? Math.floor(packageCount) : 1);
  if (serial || safeCpus === 1) {
    return { concurrency: 1, jestMaxWorkers: null, serial: true };
  }
  // Balance package-level concurrency with per-package Jest workers so total workers
  // stay within the host CPU budget instead of oversubscribing cores.
  const targetWorkersPerPackage = safeCpus >= 4 ? 2 : 1;
  const concurrency = Math.min(
    safePackages,
    Math.max(1, Math.floor(safeCpus / targetWorkersPerPackage)),
  );
  const jestMaxWorkers = Math.max(1, Math.floor(safeCpus / concurrency));
  return { concurrency, jestMaxWorkers, serial: false };
}

export function buildPackageCommandArgs(packageName, plan, forwardedArgs) {
  const hasExplicitWorkerFlag = forwardedArgs.some(
    (arg) =>
      arg === '--runInBand' ||
      arg === '-i' ||
      arg === '--maxWorkers' ||
      arg.startsWith('--maxWorkers=') ||
      arg === '-w',
  );
  const args = ['--filter', packageName, 'test:unit'];
  if (!hasExplicitWorkerFlag && plan.jestMaxWorkers !== null) {
    args.push(`--maxWorkers=${plan.jestMaxWorkers}`);
  }
  if (forwardedArgs.length > 0) {
    args.push(...forwardedArgs);
  }
  return args;
}

function runPackageTests(packageName, plan, forwardedArgs, cwd) {
  return new Promise((resolve) => {
    const args = buildPackageCommandArgs(packageName, plan, forwardedArgs);
    const child = spawn('pnpm', args, {
      cwd,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const chunks = [];
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', (chunk) => chunks.push(chunk));
    child.on('error', (error) => {
      chunks.push(Buffer.from(`${error.message}\n`, 'utf8'));
      resolve({ packageName, status: 1, output: Buffer.concat(chunks).toString('utf8') });
    });
    child.on('close', (code, signal) => {
      const status = code ?? (signal ? 1 : 0);
      resolve({ packageName, status, output: Buffer.concat(chunks).toString('utf8') });
    });
  });
}

export async function runAllPackages({
  packages = WORKSPACE_UNIT_PACKAGES,
  argv = process.argv.slice(2),
  cpuCount = availableParallelism(),
  cwd = fileURLToPath(new URL('../..', import.meta.url)),
  runner = runPackageTests,
  writeOutput = (text) => process.stdout.write(text),
} = {}) {
  const { serial, forwardedArgs } = parseRunnerArgs(argv);
  const plan = computePackageWorkerPlan(cpuCount, packages.length, serial);
  const queue = [...packages];
  const results = new Map();

  async function worker() {
    while (queue.length > 0) {
      const packageName = queue.shift();
      const result = await runner(packageName, plan, forwardedArgs, cwd);
      results.set(packageName, result);
    }
  }

  const workerCount = Math.min(plan.concurrency, packages.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  let failed = false;
  // Emit each package's buffered output atomically in a fixed order so Jest
  // Test Suites / Tests summary pairs are never interleaved in CI logs.
  for (const packageName of packages) {
    const result = results.get(packageName);
    const body = result.output.endsWith('\n') ? result.output : `${result.output}\n`;
    writeOutput(`\n==> ${packageName} (exit ${result.status})\n${body}`);
    if (result.status !== 0) {
      failed = true;
    }
  }
  return { failed, plan, results };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const { failed } = await runAllPackages();
  if (failed) {
    process.exitCode = 1;
  }
}
