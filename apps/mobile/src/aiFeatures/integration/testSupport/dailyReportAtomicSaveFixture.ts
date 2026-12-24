// Register the synthetic native fingerprint before loading production Calendar consumers.
import { calendarFixture } from './dailyReportCalendarTestFixture';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { dailyReportAtomicSaveConsent } from './dailyReportAtomicSaveConsent';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { readDailyReportSnapshot } from '../../../healthEvidence/healthContext/dailyReportSnapshot';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import * as recovery from '../dailyReportRecoveryBridge';
import * as diagnostics from '../dailyReportDataDiagnostics';
import {
  atomicReportService,
  edited,
  interleaveDailyReportSave,
  includedAfterProof,
  outside,
  proofProjection,
  readAtomicReportPersistence,
} from './dailyReportAtomicSaveDatabase';
import {
  prepareReportDatabase,
  reportProvider,
  reportRequest,
} from './dailyReportFailureStageFixtures';
import type { DailyReportAtomicSaveScenario } from './dailyReportAtomicSaveScenarios';

export const previous = 'previous-run';
export const candidate = 'synthetic-run';
export const competing = 'competing-run';
/** Inject only between genuine SQLite checkpoints; no personal/provider data or writes outside memory. */
export async function runAtomicSaveRace(
  scenario: DailyReportAtomicSaveScenario,
) {
  const connection = openSqliteTestDatabase(':memory:');
  const controller = new AbortController();
  const native = scenario.includes('calendar') ? calendarFixture() : undefined;
  const listEvents = native && jest.spyOn(native.bridge, 'listEventsInRange');
  const remote = scenario.startsWith('remote') || scenario === 'refused';
  const hasPrior =
    scenario.startsWith('repeated drift') ||
    scenario === 'competing head' ||
    scenario === 'head during reproof';
  const store = createDailyReportStorage(connection.database, native?.read);
  const { auth, live, selectionWitness, switchSelection } =
    dailyReportAtomicSaveConsent(
      scenario === 'refused',
      scenario.startsWith('remote '),
    );
  const baseRecovery = recovery.createDailyReportRecoveryBridge;
  const pendingStages = jest.fn();
  const restore = jest
    .spyOn(recovery, 'createDailyReportRecoveryBridge')
    .mockImplementation((...args) => {
      const actual = baseRecovery(...args);
      return (...stageArgs) => {
        pendingStages();
        return actual(...stageArgs);
      };
    });
  let restorePublication = () => {};
  try {
    await prepareReportDatabase(connection.database);
    const repository = createRecordRepository(connection.database);
    if (
      scenario === 'unavailable proof with deletion' ||
      scenario === 'unrelated deletion' ||
      scenario === 'delete during reproof'
    )
      await repository.put('health_observation', outside('outside-delete'));
    const window = createDailyReportCalendarWindow({
      localDate: '2035-01-01',
      timeZone: 'UTC',
      requestedAt: '2035-01-01T12:00:00Z',
    });
    if (window.status !== 'ready') throw new Error('Missing synthetic day.');
    const snapshot = () =>
      readDailyReportSnapshot(connection.database, window.context, {});
    if (hasPrior) {
      const seed = await atomicReportService(
        connection.database,
        reportProvider('{"type":"result","value":{"indexes":[0]}}'),
        previous,
        false,
        async () => 'authorized',
      )(reportRequest());
      expect(seed.status).toBe('completed');
    }
    const publishCompeting = async () => {
      const prior = await store.lookup(window.context.identity);
      if (prior.status !== 'saved') throw new Error('Missing prior report.');
      const { mutationGeneration, revision } = (await snapshot())
        .sourceSnapshot;
      expect(
        await store.save({
          runId: competing,
          context: {
            ...prior.context,
            sourceSnapshot: {
              ...prior.context.sourceSnapshot,
              mutationGeneration,
              revision,
            },
          },
          result: { status: 'completed', report: prior.report },
          lineage: prior.lineage,
          mode: { kind: 'revise', expectedRunId: previous },
        }),
      ).toEqual({ status: 'saved' });
    };
    const late = async () => {
      if (native) expect(native.listeners.size).toBeGreaterThan(0);
      switch (scenario) {
        case 'repeated drift':
        case 'repeated drift calendar':
          await repository.put('health_observation', outside('outside-second'));
          break;
        case 'head during reproof':
          await publishCompeting();
          break;
        case 'new included during reproof':
          await repository.put('health_observation', includedAfterProof);
          break;
        case 'edit during reproof':
          await repository.put('health_observation', edited);
          break;
        case 'delete during reproof':
          await repository.delete('health_observation', 'outside-delete');
          break;
        case 'stop':
          controller.abort();
          break;
        case 'calendar drift':
          native!.change();
          break;
        case 'remote revoke during local proof':
        case 'selection during reproof':
          switchSelection();
          break;
        case 'read error':
          throw new Error('Synthetic proof read failure.');
      }
    };
    const interleaving = interleaveDailyReportSave(connection.database, {
      async beforeProof(reads) {
        if (reads !== 1 || !scenario.startsWith('unavailable')) return;
        if (scenario === 'unavailable proof with deletion')
          await repository.delete('health_observation', 'outside-delete');
        else
          await repository.put('health_observation', outside('outside-first'));
      },
      async afterProof(reads) {
        if (reads === 1 && scenario.startsWith('unavailable')) return;
        if (reads === 1) {
          const before = proofProjection(await snapshot());
          if (scenario === 'included edit')
            await repository.put('health_observation', edited);
          else if (scenario === 'unrelated deletion')
            await repository.delete('health_observation', 'outside-delete');
          else {
            if (scenario === 'competing head') await publishCompeting();
            await repository.put(
              'health_observation',
              outside('outside-first'),
            );
          }
          if (scenario === 'equivalent')
            expect(proofProjection(await snapshot())).toBe(before);
        } else if (reads === 2) await late();
      },
      beforeWrite: attempt => {
        if (attempt === 2 && scenario === 'second save error')
          throw new Error('Synthetic local save failure.');
      },
      didWrite: n => {
        if (n === 2 && /during (atomic )?save$/.test(scenario))
          switchSelection();
      },
      didCommit: attempt => {
        if (attempt !== 2) return;
        if (scenario === 'selection after commit') switchSelection();
        if (scenario === 'stop after commit') controller.abort();
      },
    });
    const model = reportProvider('{"type":"result","value":{"indexes":[0]}}');
    const dispatched = jest.spyOn(model, 'generate');
    const post = diagnostics.postProviderProof;
    const markPublicationProof = jest
      .spyOn(diagnostics, 'postProviderProof')
      .mockImplementation((signal, work) => {
        interleaving.returned();
        return post(signal, work);
      });
    restorePublication = () => markPublicationProof.mockRestore();
    const outcome = await atomicReportService(
      interleaving.database,
      model,
      candidate,
      remote,
      auth,
      native,
      scenario === 'no selection witness' ? undefined : selectionWitness,
      live,
    )({
      ...reportRequest(controller.signal),
      ...(hasPrior
        ? { mode: { kind: 'revise' as const, expectedRunId: previous } }
        : {}),
    });
    if (listEvents) expect(listEvents).toHaveBeenCalled();
    const persisted = await readAtomicReportPersistence(
      connection.database,
      candidate,
    );
    const saved = await store.lookup(window.context.identity);
    return {
      outcome,
      auth,
      dispatched,
      ...interleaving.observations(),
      ...persisted,
      saved,
      native,
      pendingStages,
    };
  } finally {
    restorePublication();
    restore.mockRestore();
    connection.close();
  }
}
