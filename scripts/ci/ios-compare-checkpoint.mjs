// Comparison for #4671 only, not for `main`: write one more checkpoint a fixed time after a stage event, so that
// a Mac that stops completely has already uploaded its record. In run 51845614783 even minute 5 was lost.
import { appendFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { readStages } from './ios-job-stages.mjs';
import { finishedPath } from './ios-process-reader.mjs';
import { writeCheckpoint } from './ios-progress.mjs';

/** The job waits for its background steps, so this ends before the job limit in every case. */
const latestSeconds = 1140;

/** Return the checkpoint directory, or null when the job finished or the event never came. */
export async function checkpointAfter(
  directory,
  name,
  { stage, event, seconds },
  { env = process.env, pollMs = 1_000 } = {},
) {
  const until = Number(env.OROT_JOB_STARTED_AT_MS) + latestSeconds * 1000;
  if (!Number.isFinite(until)) throw new Error('A checkpoint needs the job start time');
  for (;;) {
    const now = Date.now();
    if (existsSync(finishedPath(directory)) || now >= until) return null;
    const entry = readStages(join(directory, 'stages.jsonl')).find(
      (item) => item.stage === stage && item.event === event,
    );
    if (entry && now >= entry.at + seconds * 1000) return writeCheckpoint(directory, name, now);
    await delay(pollMs);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [directory, name, stage, event, seconds, ...extra] = process.argv.slice(2);
  if (
    extra.length ||
    !/^[a-z0-9-]+$/.test(name ?? '') ||
    !['started', 'finished'].includes(event) ||
    !/^\d+$/.test(seconds ?? '')
  )
    throw new Error(
      'Usage: ios-compare-checkpoint.mjs <directory> <checkpoint> <stage> <started|finished> <seconds>',
    );
  const written = await checkpointAfter(resolve(directory), name, {
    stage,
    event,
    seconds: Number(seconds),
  });
  if (written && process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, 'written=true\n');
}
