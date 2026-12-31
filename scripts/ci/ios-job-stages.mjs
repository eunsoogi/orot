// Shared clock and stage record for hosted iOS jobs. GitHub ends a job at its 20-minute limit and the
// result then names no stage, so each command stops earlier and leaves its name and times on disk.
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const jobLimitSeconds = 20 * 60;

/**
 * Latest end of each stage in seconds after checkout started. The order leaves time for the work that follows.
 * - test-invocation: `xcodebuild` receives SIGINT here, then needs about 30 seconds to write its result bundle.
 *   Passing jobs have ended their tests later than this, so an earlier stop would fail more of them.
 * - app-preparation, speech-assets, tests: backstop for a whole command when an inner process ignores that stop.
 * - attachment-export: it does not start after a stopped test, because the uploaded bundle has the attachments.
 * - compile: packaging and upload take about 25 seconds, so a later compile could not finish the job.
 * - first-group-*: the first of two test groups in one job ends here, so that after a stall the second one can still
 *   boot its own Simulator. docs/ci-performance.md has the sample.
 * - packaging: after a stop the job needs about 16 more seconds, and GitHub counts from up to 5 seconds
 *   before checkout. A later stop could end the job as cancelled instead of failed.
 */
export const stageDeadlineSeconds = Object.freeze({
  'product-verification': 1100,
  'product-rejection': 1100,
  'speech-runtime': 1100,
  'simulator-boot': 1100,
  'test-invocation': 1100,
  'app-preparation': 1155,
  'speech-assets': 1155,
  tests: 1155,
  'first-group-invocation': 660,
  'first-group-tests': 715,
  'first-group-release': 800,
  'attachment-export': 1130,
  'simulator-cleanup': 1175,
  compile: 1145,
  packaging: 1170,
});

/**
 * Longest run of one stage, counted from its own start. A preparation that needs longer is a stall: the slowest of
 * 116 passing jobs needed 355 seconds, and no job with a longer one passed. docs/ci-performance.md has the sample.
 */
export const stageLimitSeconds = Object.freeze({ 'app-preparation': 480 });

/** Packaging has nothing to save when it is stopped, so it gets less time than the default. */
export const stageStopGraceMs = Object.freeze({ packaging: 2_000 });

/** Cleanup still gets this long when an earlier stage used the whole allowance. */
export const minimumCleanupMs = 10_000;

/** Return the time left for a stage, or null outside a hosted job, where no job limit applies. */
export function remainingStageMs(stage, env = process.env, now = Date.now()) {
  const deadline = stageDeadlineSeconds[stage];
  if (!deadline) throw new Error('Unknown iOS job stage: ' + stage);
  const value = env.OROT_JOB_STARTED_AT_MS;
  if (value === undefined || value === '') return null;
  if (!/^[1-9]\d{12}$/.test(value)) throw new Error('Invalid iOS job start time');
  const remaining = Number(value) + deadline * 1000 - now;
  return stage === 'simulator-cleanup' ? Math.max(remaining, minimumCleanupMs) : remaining;
}

/**
 * Identify one run of a stage and its end for the processes below it. A stage inside another one keeps the
 * outer identity as its prefix and cannot end later.
 */
export function stageRunEnvironment(stage, env = process.env, now = Date.now()) {
  const run = randomUUID();
  const remaining = remainingStageMs(stage, env, now);
  const ends = [
    remaining === null
      ? Infinity
      : now + Math.min(remaining, (stageLimitSeconds[stage] ?? Infinity) * 1000),
    Number(env.OROT_JOB_STAGE_ENDS_AT_MS || Infinity),
  ];
  const end = Math.min(...ends);
  return {
    OROT_JOB_STAGE_RUN: env.OROT_JOB_STAGE_RUN ? `${env.OROT_JOB_STAGE_RUN}/${run}` : run,
    ...(Number.isFinite(end) ? { OROT_JOB_STAGE_ENDS_AT_MS: String(end) } : {}),
  };
}

/** Append one line at once, so an abruptly ended job still shows which stage was running. */
export function recordStage(entry, env = process.env) {
  const path = env.OROT_JOB_STAGES;
  if (!path) return;
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, JSON.stringify(entry) + '\n');
}

export function readStages(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

/** Checkout creates `.git` first on an ephemeral host. An implausible time falls back to now. */
export function checkoutStartedAt(repository = '.', now = Date.now()) {
  try {
    const created = Math.floor(statSync(join(repository, '.git')).birthtimeMs);
    if (created > now - jobLimitSeconds * 1000 && created <= now) return created;
  } catch {
    // A missing timestamp must not block host setup; the later start only shortens the reserve.
  }
  return now;
}

/** Start the record and pass the clock to every later step of this job. */
export function beginJob(
  directory,
  { env = process.env, now = Date.now(), repository = '.' } = {},
) {
  const started = checkoutStartedAt(repository, now);
  const path = resolve(directory, 'stages.jsonl');
  recordStage(
    { stage: 'checkout', event: 'finished', outcome: 'completed', startedAt: started, at: now },
    { OROT_JOB_STAGES: path },
  );
  if (env.GITHUB_ENV)
    appendFileSync(env.GITHUB_ENV, `OROT_JOB_STARTED_AT_MS=${started}\nOROT_JOB_STAGES=${path}\n`);
}

/** Record steps that run as separate actions: they lasted from the previous record until now. */
export function markStage(stage, env = process.env, now = Date.now()) {
  if (!/^[a-z][a-z-]*$/.test(stage ?? '')) throw new Error('Invalid iOS job stage name');
  if (!env.OROT_JOB_STAGES) return;
  const startedAt = readStages(env.OROT_JOB_STAGES).at(-1)?.at ?? now;
  recordStage({ stage, event: 'finished', outcome: 'completed', startedAt, at: now }, env);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, value, ...extra] = process.argv.slice(2);
  if (!value || extra.length || !['begin', 'mark'].includes(command))
    throw new Error('Usage: ios-job-stages.mjs <begin <log-directory>|mark <stage>>');
  if (command === 'begin') beginJob(value);
  else markStage(value);
}
