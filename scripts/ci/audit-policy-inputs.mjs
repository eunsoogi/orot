import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isNarrowablePath } from './check-scope.mjs';
import { readTraces } from './policy-input-trace.mjs';
import {
  ALWAYS,
  CATALOGUE_PATH,
  inputMatches,
  listPolicyTests,
  parseCatalogue,
  TOOLS_ONLY,
} from './policy-test-inputs.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '');
const MAX_INPUTS = 8;
const covered = (inputs, path) => inputs.some((input) => inputMatches(input, path));

const isRepositoryDirectory = (path) =>
  statSync(join(ROOT, path), { throwIfNoEntry: false })?.isDirectory() === true;

/** Reduce one test's reads to the inputs that can change without forcing a complete run. */
export function relevantInputs(reads, isDirectory = isRepositoryDirectory) {
  const { lists } = reads;
  // Access checks and link lookups name directories without a mode, so ask the checkout.
  const files = new Set([...reads.files].filter((path) => !isDirectory(path)));
  const directories = [...reads.directories, ...reads.files].filter((path) => !files.has(path));
  // Git's index and history describe the whole tree, so any change can alter the result.
  if ([...files].some((path) => /^\.git\/(?:index|HEAD|packed-refs|objects|refs)/.test(path)))
    return { always: 'reads the Git tree', inputs: [] };
  if (lists.has('.')) return { always: 'lists the repository root', inputs: [] };
  // Installed packages are fixed by the lockfile, which already forces a complete run.
  const source = (path) => !path.split('/').includes('node_modules');
  const inputs = [
    ...[...files].filter((path) => source(path) && isNarrowablePath(path)),
    ...[...lists]
      .filter((path) => source(path) && isNarrowablePath(`${path}/x`))
      .map((path) => `${path}/**`),
  ];
  // Parents of a read file exist because of it. Any other directory probe needs its own entry.
  for (const path of new Set(directories))
    if (
      source(path) &&
      isNarrowablePath(`${path}/x`) &&
      ![...files, ...inputs].some((input) => input.startsWith(`${path}/`)) &&
      !covered(inputs, `${path}/x`)
    )
      inputs.push(`${path}/**`);
  return { always: null, inputs };
}

/** Shorten long lists by widening them to parent directories, never by dropping an input. */
export function summarizeInputs(inputs) {
  const minimal = (list) =>
    [...new Set(list)]
      .filter((input) => !list.some((other) => other !== input && covered([other], input)))
      .sort();
  let result = minimal(inputs);
  for (let depth = 12; result.length > MAX_INPUTS && depth > 1; depth -= 1)
    result = minimal(
      result.map((input) => {
        const parts = input.split('/');
        return parts.length > depth ? `${parts.slice(0, depth).join('/')}/**` : input;
      }),
    );
  return result.length > MAX_INPUTS ? [ALWAYS] : result;
}

/** Compare observed reads with declared inputs and propose a corrected row for every test. */
export function auditInputs(tests, reads, catalogue) {
  const problems = [];
  const rows = tests.map((test) => {
    const observed = reads.get(test);
    if (!observed) {
      problems.push(`${test}: no trace was recorded`);
      return [test, [ALWAYS]];
    }
    const { always, inputs } = relevantInputs(observed);
    const declared = catalogue.get(test);
    // Undeclared and repository-wide tests always run, so they cannot miss an input.
    if (declared && declared[0] !== ALWAYS) {
      if (always) problems.push(`${test}: ${always} but is not declared ${ALWAYS}`);
      for (const input of inputs)
        if (!covered(declared, input)) problems.push(`${test}: undeclared input ${input}`);
    }
    return [test, always ? [ALWAYS] : inputs.length ? summarizeInputs(inputs) : [TOOLS_ONLY]];
  });
  return { problems, rows };
}

export function formatRows(rows) {
  return rows
    .map(
      ([test, inputs]) => `| \`${test}\` | ${inputs.map((input) => `\`${input}\``).join(', ')} |`,
    )
    .join('\n');
}

/** Trace one test alone so that every process it starts belongs to it. */
async function traceTest(test, directory) {
  mkdirSync(directory, { recursive: true });
  // Kernel-level tracing also covers Git, shell, Ruby and other programs that tests start.
  const child = spawn(
    'strace',
    [
      ...['-f', '-ff', '-qq', '-y', '-s', '4096', '--seccomp-bpf'],
      ...['-e', 'trace=%file,%process,getdents64,fchdir', '-e', 'signal=none'],
      ...['-o', join(directory, 'trace'), process.execPath, '--test', test],
    ],
    { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const output = [];
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (chunk) => output.push(chunk));
  const status = await new Promise((done, fail) => {
    child.on('error', fail);
    child.on('close', done);
  });
  if (status !== 0) console.error(Buffer.concat(output).toString('utf8'));
  return { status, reads: readTraces(directory, ROOT) };
}

async function main() {
  const output = resolve(process.argv[2] ?? 'artifacts/policy-inputs');
  const tests = listPolicyTests();
  const reads = new Map();
  const failed = [];
  const queue = [...tests.entries()];
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [index, test] = next;
      const result = await traceTest(test, join(output, 'traces', String(index)));
      reads.set(test, result.reads);
      if (result.status !== 0) failed.push(`${test}: exited with status ${result.status}`);
    }
  };
  // The Node.js test runner uses the same number of concurrent files.
  await Promise.all(Array.from({ length: Math.max(1, availableParallelism() - 1) }, worker));
  const catalogue = parseCatalogue(readFileSync(join(ROOT, CATALOGUE_PATH), 'utf8'));
  const { problems, rows } = auditInputs(tests, reads, catalogue);
  writeFileSync(join(output, 'observed-rows.md'), formatRows(rows) + '\n');
  writeFileSync(
    join(output, 'observed-inputs.json'),
    JSON.stringify(
      Object.fromEntries([...reads].sort().map(([test, value]) => [test, relevantInputs(value)])),
      null,
      1,
    ),
  );
  problems.push(...failed);
  console.log(
    `Audited ${reads.size} of ${tests.length} policy tests; ${problems.length} problems.`,
  );
  for (const problem of problems) console.error(problem);
  if (problems.length) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Policy input audit failed: ${error.message}`);
    process.exitCode = 1;
  });
}
