import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/hiddenSymbols';
import '../../../test-support/mocks/ownedRepositories';
import '../../../test-support/mocks/deviceKeychain';
import { act, render, screen } from '@testing-library/react-native';
import { HealthObservationSchema } from '@orot/domain';
import { createRecordRepository } from '@orot/storage';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import {
  captureDisplayTransitions,
  exerciseDisplayTransitions,
} from '../../../test-support/displayTransitions';
import { seedRoutesDailyReport } from '../../../e2e/routesDailyReportFixture';
import { createDailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import { createDailyReportStorage } from '../../storage/dailyReportStorage';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { dailyReportDeviceAuthorityFixture } from '../../storage/testSupport/dailyReportDeviceAuthorityFixture';
import { mockManualHistoryScreenOwner } from '../testSupport/manualHistoryScreenOwner';
import {
  bookmarkLoader,
  detailRoute,
} from '../testSupport/savedBookmarkForegroundFixture';
import { SavedMemoryDetail } from '../SavedMemoryDetail';

jest.mock('../openSavedGeneratedReportReferences');

test('a superseded Daily bookmark keeps its exact proven body and not the newer report', async () => {
  await withMigratedDatabase(
    async ({ database: sqlite }) => {
      dailyReportDeviceAuthorityFixture();
      const database = guardedNativeDatabase(sqlite);
      const records = createRecordRepository(database);
      mockManualHistoryScreenOwner(database, records);
      const observation = HealthObservationSchema.parse({
        id: 'synthetic-daily-observation',
        effectiveAt: '2035-01-01T01:00:00Z',
        recordedAt: '2035-01-01T01:00:00Z',
        ingestedAt: '2035-01-01T01:00:00Z',
        provenance: { origin: 'user_reported', sourceRecordIds: [] },
        reviewState: { status: 'unreviewed' },
        observationKind: 'measurement',
        concept: 'heart_rate',
        value: { kind: 'quantity', amount: 72, unit: 'count/min' },
      });
      await records.put('health_observation', observation);
      const originalBody = 'Synthetic first Daily report body.';
      const revisedBody = 'Synthetic revised Daily report body.';
      await seedRoutesDailyReport(
        database,
        observation,
        'synthetic-daily-first',
        originalBody,
      );
      const day = createDailyReportCalendarWindow({
        localDate: '2035-01-01',
        timeZone: 'UTC',
        requestedAt: '2035-01-01T12:00:00.000Z',
      });
      if (day.status !== 'ready') throw new Error('Invalid fixture day');
      const identity = day.context.identity;
      const reports = createDailyReportStorage(database);
      const original = await reports.lookup(identity);
      if (original.status !== 'saved')
        throw new Error('Original report not saved');
      const archive = createConversationArtifactStorage(database);
      const sessionId = 'synthetic-daily-bookmark-owner';
      const id = 'synthetic-daily-bookmark';
      await archive.createSession(sessionId, await archive.currentGeneration());
      await archive.startRequest({
        id,
        sessionId,
        sessionVersion: 0,
        question: 'Synthetic question',
        createdAt: '2035-01-01T12:02:00.000Z',
      });
      await archive.append({
        id,
        sessionId,
        createdAt: '2035-01-01T12:02:00.000Z',
        providerId: 'synthetic-local',
        modelId: 'synthetic-routes',
        status: 'complete',
        question: 'Synthetic question',
        answer: 'Synthetic answer',
        sources: [],
        citations: [],
        dailyReport: {
          identity,
          runId: original.runId,
          revision: original.revision,
        },
      });
      expect(
        await archive.bookmarkDailyReport({
          artifactId: id,
          lease: { id: sessionId, version: 0 },
          current: () => true,
        }),
      ).toBe(true);
      const priorCatalog = await archive.listSavedGeneratedReportReferences();
      expect(priorCatalog).toHaveLength(1);
      await archive.createSession(
        'unrelated-daily-session',
        await archive.currentGeneration(),
      );
      const app = captureDisplayTransitions();
      const { owner, load, admitted } = bookmarkLoader(database, 'daily');
      const view = await render(
        <SavedMemoryDetail
          memoryId={'generated-report:' + id}
          ownership={detailRoute()}
          selectedOwner={owner}
          load={load}
        />,
      );
      try {
        await screen.findByText(originalBody);
        // Mere lifecycle edges keep the exact already settled body, with no
        // new catalog request. The later real commit is a different event.
        await exerciseDisplayTransitions(app, () => {
          expect(screen.getByText(originalBody)).toBeTruthy();
          expect(screen.queryByText(revisedBody)).toBeNull();
          expect(load).toHaveBeenCalledTimes(1);
        });
        await act(async () => app.move('background'));
        expect(screen.getByText(originalBody)).toBeTruthy();
        await act(async () => {
          expect(
            await reports.save({
              runId: 'synthetic-daily-revised',
              context: original.context,
              lineage: original.lineage,
              mode: { kind: 'revise', expectedRunId: original.runId },
              result: {
                status: 'completed',
                report: {
                  ...original.report,
                  generatedAt: '2035-01-01T12:03:00.000Z',
                  observations: original.report.observations.map(item => ({
                    ...item,
                    text: revisedBody,
                  })),
                },
              },
            }),
          ).toEqual({ status: 'saved' });
          expect(
            await archive.readSavedGeneratedReportReference(id, () => true),
          ).toMatchObject({
            runId: original.runId,
            revision: original.revision,
            report: {
              observations: [expect.objectContaining({ text: originalBody })],
            },
          });
          expect(await archive.listSavedGeneratedReportReferences()).toEqual(
            priorCatalog,
          );
          // A real independent conversation visibility commit invokes the common material follow.
          await archive.deleteSession('unrelated-daily-session');
          await Promise.all(admitted);
        });
        // This is a new protected read after an actual commit, not an ordinary
        // background/return. Its current admission cannot finish until active.
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.queryByText(revisedBody)).toBeNull();
        expect(load).toHaveBeenCalledTimes(2);
        await act(async () => app.move('active'));
        expect(await screen.findByText(originalBody)).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.queryByText(revisedBody)).toBeNull();
        expect(load).toHaveBeenCalledTimes(2);
      } finally {
        await view.unmount();
        app.restore();
      }
    },
    { file: true },
  );
});
