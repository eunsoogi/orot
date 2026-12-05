import type { SqlDatabase } from '@orot/storage';
import {
  periodWindow,
  visitHealthFixture,
} from '../../../agent/visitQuestions/testing/healthContextFixture';
import {
  createHealthContextReader,
  type HealthContextReader,
} from '../../../healthEvidence/healthContext/reader';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { commitHealthKitChanges } from '../../../healthkit/commitHealthKitChanges';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { loadSavedVisitQuestionState } from '../savedVisitQuestions';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';

// An automatic HealthKit sync commits while a saved Visit Questions list is
// read. Real file-backed SQLite and aggregation with synthetic data only.

type Fixture = Awaited<ReturnType<typeof visitHealthFixture>>;

async function withFixture(run: (f: Fixture) => Promise<void>) {
  const directory = mkdtempSync(join(tmpdir(), 'orot-visit-health-sync-'));
  const f = await visitHealthFixture(
    'measurements',
    join(directory, 'records.sqlite'),
  );
  try {
    await f.save();
    await run(f);
  } finally {
    f.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

/** Commits one HealthKit put right after each of the next `syncs` reader
 * transactions, between the aggregation commit and its post-commit check. */
function interleaveSyncs(f: Fixture, effectiveAt: string) {
  const state = { pending: 0, committed: 0 };
  const database = new Proxy(f.database as SqlDatabase, {
    get(target, key, receiver) {
      if (key !== 'transaction') return Reflect.get(target, key, receiver);
      return async (operation: Parameters<SqlDatabase['transaction']>[0]) => {
        const result = await target.transaction(operation);
        if (state.pending > 0) {
          state.pending--;
          await commitHealthKitChanges(f.records, async writer => {
            await writer.put('health_observation', {
              ...f.observation,
              id: `synthetic-sync-${state.committed++}`,
              effectiveAt,
            });
            return 0;
          });
        }
        return result;
      };
    },
  });
  return { state, read: createHealthContextReader(database) };
}

async function warm(read: HealthContextReader) {
  // Preparation must not be the intercepted transaction.
  await read(periodWindow, ['sleep']);
}

const load = (f: Fixture, read: HealthContextReader) =>
  loadSavedVisitQuestionState({
    appointmentId: f.prepared.appointment.id,
    registry: new LocalEvidenceReferenceRegistry(),
    sourceReader: createLocalHealthEvidenceRepository(f.database),
    readHealthContext: read,
    records: f.records,
  });

const outcome = (result: Awaited<ReturnType<typeof load>>) =>
  result.status === 'ready' ? 'ready' : result.failureReason;

test('an unrelated HealthKit addition right after the period aggregation commits keeps the saved list readable', () =>
  withFixture(async f => {
    const { state, read } = interleaveSyncs(f, '2012-01-01T00:00:00Z');
    await warm(read);
    state.pending = 1;
    const result = await load(f, read);
    expect(state.committed).toBe(1);
    expect(outcome(result)).toBe('ready');
    expect(result.status === 'ready' && result.restorationWarning).toBe(false);
  }));

test('an addition inside the cited period during the read is still reported as a changed source', () =>
  withFixture(async f => {
    const { state, read } = interleaveSyncs(f, '2026-10-02T01:00:00Z');
    await warm(read);
    state.pending = 1;
    const result = await load(f, read);
    expect(state.committed).toBe(1);
    expect(outcome(result)).toBe('ready');
    expect(result.status === 'ready' && result.restorationWarning).toBe(true);
  }));

test('commits overlapping every bounded attempt fail the read once and a later read recovers', () =>
  withFixture(async f => {
    const { state, read } = interleaveSyncs(f, '2012-01-01T00:00:00Z');
    await warm(read);
    state.pending = 100;
    expect(outcome(await load(f, read))).toBe('storage_read_failed');
    // Bounded: one interleaved commit per attempt, never an unbounded loop.
    expect(state.committed).toBe(3);
    state.pending = 0;
    expect(outcome(await load(f, read))).toBe('ready');
  }));

test('a storage error from the period read is reported without another attempt', () =>
  withFixture(async f => {
    const failing = jest.fn<ReturnType<HealthContextReader>, []>(async () => {
      throw new Error('Synthetic storage failure.');
    });
    expect(outcome(await load(f, failing))).toBe('storage_read_failed');
    expect(failing).toHaveBeenCalledTimes(1);
  }));
