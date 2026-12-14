import { AppState } from 'react-native';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import { createGeneratedReportReader } from '../../generatedReports/readers';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import {
  createOverviewHealthSummaryStorage,
  readOverviewHealthSummary,
} from './overviewHealthSummaryRead';
import { seed, originals } from './testSupport/coldSummaryArchive';
jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('../../encounterReview/localEncounterProtection');
registerOverviewNativeSceneFixture();
const phase = AppState.currentState;
beforeEach(() => {
  AppState.currentState = 'active';
  jest
    .mocked(bindLocalProtectedDataGeneration)
    .mockReturnValue(async () => true);
});
afterEach(() => {
  AppState.currentState = phase;
});

test.each(['hidden', 'marked'] as const)(
  'a %s conversation cannot authorize or retire an independently owned catalog summary',
  async mode => {
    const s = await seed();
    for (let n = 0; n < 2; n++) {
      const fresh = openSqliteTestDatabase(s.file);
      try {
        const db = guardedNativeDatabase(fresh.database);
        const read = () =>
          readOverviewHealthSummary(
            async () =>
              createOverviewHealthSummaryStorage(
                db,
                createConversationArtifactStorage(db),
                () => true,
              ),
            s.lease,
            undefined,
            () => true,
          );
        if (n === 0) {
          if (mode === 'hidden')
            await db.execute(
              'UPDATE conversation_artifact_sessions SET hidden=1 WHERE id=?',
              [s.lease.id],
            );
          else
            await db.execute(
              'INSERT INTO conversation_deleted_artifacts VALUES(?)',
              [s.id],
            );
        }
        if (mode === 'hidden') await expect(read()).rejects.toThrow(/retired/);
        else {
          const selected = await read();
          expect(selected?.status).toBe('saved');
          if (selected?.status === 'saved')
            expect(selected.target.turnId).not.toBe(s.id);
        }
        let current = true;
        const reader = createGeneratedReportReader(
          db,
          undefined,
          () => current,
        );
        const signal = new AbortController().signal;
        const rows = (await reader.list()).filter(
          row => row.id === s.summaryId,
        );
        expect(rows).toHaveLength(1);
        const row = rows[0]!;
        const detail = await reader.read(row, signal);
        expect(detail?.analysis?.savedSummary).toMatchObject({
          id: s.summaryId,
        });
        const target = detail?.conversationSources?.target;
        if (!target || !('standaloneSummaryRevision' in target))
          throw Error('No saved source');
        const source = await reader.standaloneSummarySources!(
          target,
          0,
          signal,
        );
        expect(source).toBeDefined();
        const pending = reader.read(row, signal);
        current = false;
        expect(await pending).toBeNull();
        expect(
          await reader.standaloneSummarySources!(target, 0, signal),
        ).toBeUndefined();
        expect(await source!.read(signal)).toEqual({ status: 'unavailable' });
        expect(await reader.read(row, signal)).toBeNull();
        expect(await reader.read({ ...row }, signal)).toBeNull();
        const other = createGeneratedReportReader(db, undefined, () => true);
        expect(await other.read(row, signal)).toBeNull();
        const freshRow = (await other.list()).find(
          item => item.id === s.summaryId,
        )!;
        expect(
          (await other.read(freshRow, signal))?.analysis?.savedSummary,
        ).toMatchObject({ id: s.summaryId });
        await expect(reader.list()).rejects.toThrow(/retired/);
        expect(await originals(db, s.id)).toEqual(s.neighbor);
      } finally {
        fresh.close();
      }
    }
  },
);
