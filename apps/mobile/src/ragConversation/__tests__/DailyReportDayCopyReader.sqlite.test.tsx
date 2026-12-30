import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/hiddenSymbols';
import '../../../test-support/mocks/ownedRepositories';
import '../../../test-support/mocks/deviceKeychain';
import '../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { createDailyReportIdentity } from '@orot/domain';
import { createRecordRepository } from '@orot/storage';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { installDisplayTransitions } from '../../../test-support/displayTransitions';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import {
  reportObservation,
  reportProvider,
  reportRequest,
  reportService,
} from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { conversationDailyReportText } from '../../aiFeatures/integration/conversationDailyReportText';
import { createDailyReportStorage } from '../../storage/dailyReportStorage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { dailyReportDeviceAuthorityFixture } from '../../storage/testSupport/dailyReportDeviceAuthorityFixture';
import { savedBodies } from '../../storage/testSupport/savedReportAvailabilityFixture';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { listGeneratedReports } from '../../generatedReports/catalog';
import { readSavedDailyDetail } from '../../generatedReports/readSavedDailyDetail';
import { GeneratedReportContent } from '../../generatedReports/GeneratedReportContent';
import { OverviewRetainedDailyWidget } from '../../routes/overview/OverviewRetainedDailyWidget';
import { SavedMemoryDetail } from '../../memory/SavedMemoryDetail';
import { mockManualHistoryScreenOwner } from '../../memory/testSupport/manualHistoryScreenOwner';
import {
  bookmarkLoader,
  detailRoute,
} from '../../memory/testSupport/savedBookmarkForegroundFixture';

jest.mock('../../memory/openSavedGeneratedReportReferences');

const exercise = installDisplayTransitions();
const sourceText = '기록된 심박수 측정값은 72 회/분이에요.';
const currentHeading = '오늘의 핵심';
const pastHeading = '이날의 핵심';

test.each([1, 2])(
  'exact saved Daily date through Overview, Records and Memory, local day %s',
  async currentDay => {
    await withMigratedDatabase(async ({ database: sqlite }) => {
      dailyReportDeviceAuthorityFixture();
      const database = guardedNativeDatabase(sqlite);
      const records = createRecordRepository(database);
      mockManualHistoryScreenOwner(database, records);
      await records.put('health_observation', reportObservation);
      const model = reportProvider();
      const generate = jest.spyOn(model, 'generate');
      const completed = await reportService(database, model)(reportRequest());
      expect(completed.status).toBe('completed');
      if (completed.status !== 'completed')
        throw new Error('Synthetic generation failed');
      const identity = completed.context.identity;
      const reports = createDailyReportStorage(database);
      const saved = await reports.lookup(identity);
      if (saved.status !== 'saved')
        throw new Error('Missing exact saved report');
      const originalBodies = await savedBodies(database);
      const canonical = conversationDailyReportText(saved);
      expect(canonical).toContain(currentHeading);
      expect(canonical).toContain(sourceText);
      const calls = generate.mock.calls.length;
      const clock = jest
        .spyOn(today, 'todayIdentity')
        .mockReturnValue(
          createDailyReportIdentity(
            `2035-01-0${currentDay}`,
            identity.timeZone,
          ),
        );
      const heading = currentDay === 1 ? currentHeading : pastHeading;
      const absent = currentDay === 1 ? pastHeading : currentHeading;
      try {
        const overview = await render(
          <OverviewRetainedDailyWidget
            read={{ status: 'saved', value: saved }}
            busy={false}
            disabled={false}
            regeneration={() => true}
            onCreate={jest.fn()}
            dailyReportSources={undefined}
            canAct={() => true}
            invalidate={jest.fn()}
          />,
        );
        try {
          expect(await screen.findByText(heading)).toBeVisible();
          expect(screen.queryByText(absent)).toBeNull();
          await fireEvent.press(
            screen.getByTestId('overview-artifact-daily-report-details'),
          );
          const detail = within(
            await screen.findByTestId('overview-daily-report-detail'),
          );
          expect(detail.getByText(heading)).toBeVisible();
          expect(detail.getByText(sourceText)).toBeVisible();
          expect(detail.queryByText(absent)).toBeNull();
        } finally {
          await overview.unmount();
        }

        const row = (await listGeneratedReports(database)).find(
          value => value.id === saved.runId,
        );
        if (!row) throw new Error('Missing actual catalog row');
        const detail = await readSavedDailyDetail(database, row, () => true);
        if (!detail) throw new Error('Missing actual saved Records detail');
        const recordsView = await render(
          <GeneratedReportContent detail={detail} savedReader />,
        );
        try {
          await exercise(() => {
            expect(screen.getByText(heading)).toBeVisible();
            expect(screen.getByText(sourceText)).toBeVisible();
            expect(screen.queryByText(absent)).toBeNull();
          });
        } finally {
          await recordsView.unmount();
        }

        const archive = createConversationArtifactStorage(database);
        const sessionId = 'synthetic-daily-day-copy-owner';
        const id = 'synthetic-daily-day-copy-bookmark';
        await archive.createSession(
          sessionId,
          await archive.currentGeneration(),
        );
        const createdAt = '2035-01-01T12:02:00.000Z';
        await archive.startRequest({
          id,
          sessionId,
          sessionVersion: 0,
          question: 'Synthetic daily report question',
          createdAt,
        });
        await archive.append({
          id,
          sessionId,
          createdAt,
          providerId: 'synthetic-local',
          modelId: 'synthetic-routes',
          status: 'complete',
          question: 'Synthetic daily report question',
          answer: canonical,
          sources: [],
          citations: [],
          dailyReport: {
            identity,
            runId: saved.runId,
            revision: saved.revision,
          },
        });
        expect(
          await archive.bookmarkDailyReport({
            artifactId: id,
            lease: { id: sessionId, version: 0 },
            current: () => true,
          }),
        ).toBe(true);
        const savedRefs = await archive.listSavedGeneratedReportReferences();
        const { owner, load } = bookmarkLoader(database, 'daily');
        const memory = await render(
          <SavedMemoryDetail
            memoryId={'generated-report:' + id}
            ownership={detailRoute()}
            selectedOwner={owner}
            load={load}
          />,
        );
        try {
          expect(await screen.findByText(sourceText)).toBeVisible();
          await exercise(() => {
            expect(screen.getByText(heading)).toBeVisible();
            expect(screen.getByText(sourceText)).toBeVisible();
            expect(screen.queryByText(absent)).toBeNull();
          });
          expect(load).toHaveBeenCalledTimes(1);
        } finally {
          await memory.unmount();
        }
        expect(await archive.listSavedGeneratedReportReferences()).toEqual(
          savedRefs,
        );
        expect(await savedBodies(database)).toEqual(originalBodies);
        expect(conversationDailyReportText(saved)).toBe(canonical);
        expect(generate).toHaveBeenCalledTimes(calls);
      } finally {
        clock.mockRestore();
      }
    });
  },
  30000,
);
