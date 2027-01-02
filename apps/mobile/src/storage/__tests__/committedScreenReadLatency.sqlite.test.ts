import {
  screenReads,
  type JournalMode,
} from '../testSupport/screenReadsDuringHealthKitCommit';
import {
  commitWorkoutPage,
  median,
  round,
  sleep,
  time,
  screenReaderStorePerTest,
} from '../testSupport/screenReadWorkload';
import { readDuringHeldWorkoutPage } from '../testSupport/screenReadHeldPage';

jest.mock('../officialDatabaseClient', () => ({}));
const { loadavg } = require('node:os') as { loadavg(): number[] };

declare const console: { log(...values: unknown[]): void };
declare const process: { env: Record<string, string | undefined> };
const rounds = Number(process.env.OROT_4065_ROUNDS ?? 3);
const holdMs = Number(process.env.OROT_4065_HOLD_MS ?? 200);
// Writer and reader each on their own thread, like the native owner's native thread
// per connection, so neither one's SQL takes the other's CPU time.
const threaded = process.env.OROT_4065_THREADED !== '0';
const report = (value: unknown) => {
  if (process.env.OROT_DB_CONTENTION_REPORT) console.log(JSON.stringify(value));
};

/** #4065 synthetic host measurement with the production screen reader. */
const context = screenReaderStorePerTest();

describe.each<JournalMode>(['DELETE', 'WAL'])('journal %s', journal => {
  // Criteria 1 and 2: no listed read waits for a held 200-row page.
  test('screen reads do not wait for a held HealthKit page', async () => {
    await context.open(journal, { threaded });
    const result: Record<string, unknown> = {};
    const waitedRounds: Record<string, number> = {};
    for (const screen of screenReads) {
      const idle: number[] = [];
      const expected = await screen.read(context.store);
      for (let i = 0; i < rounds; i++)
        idle.push((await time(() => screen.read(context.store))).ms);
      // The same idle read right after another connection's commit, as each
      // "during" read follows the previous round's commit: the reader then
      // reloads the pages that commit changed. Waiting `holdMs` before each
      // commit matches the inter-round idle gap of `during` without delaying
      // between the commit and the read; `idle` above keeps 0 ms between rounds.
      const afterCommit: number[] = [];
      for (let i = 0; i < rounds; i++) {
        await sleep(holdMs);
        await commitWorkoutPage(context.store);
        afterCommit.push((await time(() => screen.read(context.store))).ms);
      }
      const during: number[] = [];
      const heldDurations: number[] = [];
      let waitedForCommit = 0;
      let receiptsAfterMinimum = 0;
      for (let i = 0; i < rounds; i++) {
        const { page, result: read } = readDuringHeldWorkoutPage(
          context,
          holdMs,
          () => screen.read(context.store),
        );
        const { value, ms, end } = await read;
        heldDurations.push(page.heldMs());
        if (end >= page.minimumEndedAt()) receiptsAfterMinimum++;
        // Every connection that answered this screen was the reader.
        expect({
          screen: screen.name,
          served: [...new Set(context.served)],
        }).toEqual({
          screen: screen.name,
          served: ['reader'],
        });
        expect(value).toBe(expected);
        during.push(ms);
        const committedAt = page.committedAt();
        if (committedAt !== undefined && end >= committedAt) waitedForCommit++;
      }
      waitedRounds[screen.name] = waitedForCommit;
      const duringMs = median(during);
      const afterCommitMs = median(afterCommit);
      const idleMs = median(idle);
      result[screen.name] = {
        items: expected,
        idleMedianMs: round(idleMs),
        duringHeldPageMedianMs: round(duringMs),
        actualHeldPageMedianMs: round(median(heldDurations)),
        readReceiptsAfterMinimum: `${receiptsAfterMinimum}/${rounds}`,
        idleAfterCommitMedianMs: round(afterCommitMs),
        aboveIdleAfterCommitMs: round(duringMs - afterCommitMs),
        aboveIdleMs: round(duringMs - idleMs),
        // Criterion 2: at most 2 ms above the idle read right after a commit
        // (with the same pre-commit inter-round gap), and at most 2 ms above
        // back-to-back idle reads.
        meetsCriterion2:
          duringMs <= afterCommitMs + 2 && duringMs <= idleMs + 2,
        readsFinishedAfterCommit: `${waitedForCommit}/${rounds}`,
      };
    }
    // One reader for every screen and read; it stays open.
    expect(context.reader.counts).toEqual({ opened: 1, closed: 0, open: 1 });
    report({
      issue: 4065,
      kind: 'screen-reader',
      journal,
      rounds,
      holdMs,
      holdMode: 'minimum-and-read-receipt',
      threaded,
      load: loadavg().map(round),
      result,
    });
    // Reported first, so a failing run still lists every read.
    expect(waitedRounds).toEqual(
      Object.fromEntries(screenReads.map(screen => [screen.name, 0])),
    );
  }, 300_000);
});
