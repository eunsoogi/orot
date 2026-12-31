import {
  compatiblePrEvidenceAnchor,
  emptyPrMissCheckpoint,
  listPrEvidenceRuns,
  mergePrMissCheckpoints,
  validPrEvidenceAnchor,
} from './mobile-pr-run-inventory.mjs';
import { RUNS_READ_TOGETHER } from './main-run-history.mjs';
import {
  checkedPrAttempt,
  createPrAttemptReader,
  trustPrEvidenceRun,
} from './mobile-pr-miss-provenance.mjs';

export { mergePrMissCheckpoints, validPrEvidenceAnchor } from './mobile-pr-run-inventory.mjs';

const missKey = ({ sha, test }) => `${sha}\0${test}`;

/**
 * A checked-in qualification describes its reviewed interval, not every future PR.
 * Read later completed authoritative comparisons before a selected run and let a
 * main audit carry these misses and verified attempt prefixes into its durable
 * health record. No green run or later selector version erases a recorded miss.
 */
export function createPrMissEvidenceReader({ repository, readJson, download, now = Date.now }) {
  const readAttempt = createPrAttemptReader({ repository, readJson, download });
  return async function readPrMisses({
    anchor,
    checkpoint = null,
    excludedRunId,
    includeReviewed = false,
  } = {}) {
    const misses = new Map();
    const comparisons = new Map();
    let complete = true;
    const snapshotAt = now();
    if (
      !validPrEvidenceAnchor(anchor) ||
      !Number.isFinite(snapshotAt) ||
      Date.parse(anchor.reviewedThrough) > snapshotAt ||
      (includeReviewed && checkpoint)
    )
      return { complete: false, misses: [], comparisons: [], checkpoint };
    const before = checkpoint
      ? mergePrMissCheckpoints([checkpoint])
      : emptyPrMissCheckpoint(anchor);
    if (!before || !compatiblePrEvidenceAnchor(before.anchor, anchor))
      return { complete: false, misses: [], comparisons: [], checkpoint };
    const observed = new Map(before.observed.map((row) => [row.runId, row]));
    const finish = () => ({
      complete,
      misses: [...misses.values()].sort((a, b) => missKey(a).localeCompare(missKey(b))),
      comparisons: [...comparisons.values()].sort((a, b) => a.runId - b.runId),
      checkpoint: { ...before, observed: [...observed.values()].sort((a, b) => a.runId - b.runId) },
    });
    const record = (run, throughAttempt) =>
      observed.set(run.id, { runId: run.id, headSha: run.head_sha, throughAttempt });
    let runs;
    try {
      runs = await listPrEvidenceRuns(
        readJson,
        repository,
        before.anchor,
        includeReviewed ? Date.parse(anchor.reviewedThrough) : snapshotAt,
      );
    } catch {
      complete = false;
      return finish();
    }
    const readRun = async (run) => {
      if (run.id === Number(excludedRunId)) return;
      try {
        if (!trustPrEvidenceRun(run, repository)) return;
        const previous = observed.get(run.id);
        if (
          previous &&
          (previous.headSha !== run.head_sha || previous.throughAttempt > run.run_attempt)
        )
          throw new Error('PR run identity changed');
        const reviewedThrough = Date.parse(before.anchor.reviewedThrough);
        if (
          !includeReviewed &&
          !previous &&
          run.status === 'completed' &&
          Number.isFinite(Date.parse(run.updated_at)) &&
          Date.parse(run.updated_at) <= reviewedThrough
        ) {
          // The explicit reviewed interval belongs to the initial trusted qualification.
          // A rerun after that interval must still be observed attempt by attempt.
          record(run, run.run_attempt);
          return;
        }
        let contiguous = true;
        for (
          let number = (previous?.throughAttempt ?? 0) + 1;
          number <= run.run_attempt;
          number += 1
        ) {
          try {
            const metadata =
              number === run.run_attempt
                ? run
                : await readJson(`repos/${repository}/actions/runs/${run.id}/attempts/${number}`);
            const attempt = checkedPrAttempt(metadata, run, number);
            if (
              includeReviewed &&
              (attempt.status !== 'completed' ||
                Date.parse(attempt.updated_at) > Date.parse(anchor.reviewedThrough))
            )
              continue;
            if (
              !includeReviewed &&
              attempt.status === 'completed' &&
              Date.parse(attempt.updated_at) <= reviewedThrough
            ) {
              if (contiguous) record(run, number);
              continue;
            }
            const found = await readAttempt(run, attempt);
            // An unfinished current attempt with no settled comparison stays unread.
            if (found === null) {
              if (number !== run.run_attempt) complete = false;
              contiguous = false;
              continue;
            }
            for (const miss of found.misses) {
              const key = missKey(miss);
              const prior = misses.get(key);
              if (
                !prior ||
                prior.runId > miss.runId ||
                (prior.runId === miss.runId && prior.attempt > miss.attempt)
              )
                misses.set(key, miss);
            }
            if (found.comparison) {
              const prior = comparisons.get(run.id);
              if (prior && prior.selectorVersion !== found.comparison.selectorVersion)
                throw new Error('one PR run reported different selector versions');
              comparisons.set(run.id, {
                ...found.comparison,
                missedTests: [
                  ...new Set([...(prior?.missedTests ?? []), ...found.comparison.missedTests]),
                ].sort(),
              });
            }
            if (contiguous) record(run, number);
          } catch {
            // Preserve later known misses even if an earlier attempt is unavailable. A
            // checkpoint describes only a contiguous verified prefix, not the latest seen run.
            complete = false;
            contiguous = false;
          }
        }
      } catch {
        // A failed read never removes previously discovered misses or advances the
        // unread attempt. Continue other runs so their evidence is not discarded.
        complete = false;
      }
    };
    // Bound concurrent requests, never the history that must be inspected.
    for (let index = 0; index < runs.length; index += RUNS_READ_TOGETHER)
      await Promise.all(runs.slice(index, index + RUNS_READ_TOGETHER).map(readRun));
    return finish();
  };
}
