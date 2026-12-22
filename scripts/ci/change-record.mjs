import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SCHEMA_VERSION = 1;
const FULL_SHA = /^[a-f0-9]{40,64}$/i;

const digest = (value) => createHash('sha256').update(value).digest('hex');
const validSha = (value) => FULL_SHA.test(value ?? '') && !/^0+$/.test(value);

/** Compute one event comparison; a failed git command throws so callers select every check. */
export function gitDiff(args) {
  const result = spawnSync(
    'git',
    ['diff', '--name-status', '--find-renames', '--no-ext-diff', '-z', ...args],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
  );
  if (result.error || result.status !== 0) {
    throw new Error('git diff could not resolve the event comparison');
  }
  return result.stdout;
}

/** Name the exact comparison an event asks for, or null when it has no two-commit diff to share. */
export function comparisonArguments(eventName, payload) {
  if (eventName === 'pull_request') {
    const base = payload?.pull_request?.base?.sha;
    const head = payload?.pull_request?.head?.sha;
    return validSha(base) && validSha(head) ? [`${base}...${head}`] : null;
  }
  if (eventName === 'push') {
    const { before, after } = payload ?? {};
    return validSha(before) && validSha(after) ? [before, after] : null;
  }
  return null;
}

/** Return a recorded diff only when it is intact and answers this exact comparison. */
export function readChangeRecord(path, args) {
  if (!path) return { output: null, reason: 'not-configured' };
  let record;
  try {
    record = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    return { output: null, reason: error.code === 'ENOENT' ? 'missing' : 'unreadable' };
  }
  if (record?.schemaVersion !== SCHEMA_VERSION || typeof record.output !== 'string')
    return { output: null, reason: 'invalid' };
  // Commit IDs are immutable, so equal arguments mean an equal diff. Other arguments are stale.
  if (JSON.stringify(record.arguments) !== JSON.stringify(args))
    return { output: null, reason: 'stale' };
  if (record.sha256 !== digest(record.output)) return { output: null, reason: 'corrupt' };
  return { output: record.output, reason: 'shared' };
}

/** Share one computed comparison between the checks of an event; recompute it on any doubt. */
export function recordedDiff(
  args,
  { path = process.env.OROT_CHANGE_RECORD, runDiff = gitDiff } = {},
) {
  const recorded = readChangeRecord(path, args);
  if (path) process.stdout.write(`Change record: ${recorded.reason}\n`);
  return recorded.output ?? runDiff(args);
}

export function writeChangeRecord(path, args, output) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    JSON.stringify({
      schemaVersion: SCHEMA_VERSION,
      arguments: args,
      sha256: digest(output),
      output,
    }),
  );
}

// The CLI fills a missing record. Failure leaves no record, so selection repeats the comparison
// itself and reports the same failure through its required check.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let computed = false;
  try {
    const payload = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
    const args = comparisonArguments(process.env.GITHUB_EVENT_NAME, payload);
    const path = process.env.OROT_CHANGE_RECORD;
    if (args && path && readChangeRecord(path, args).output === null) {
      writeChangeRecord(path, args, gitDiff(args));
      computed = true;
    }
    process.stdout.write(
      `Change record source: ${computed ? 'computed' : args ? 'shared' : 'none'}\n`,
    );
  } catch (error) {
    process.stderr.write(`Change record unavailable: ${error.message}\n`);
  }
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, `computed=${computed}\n`);
}
