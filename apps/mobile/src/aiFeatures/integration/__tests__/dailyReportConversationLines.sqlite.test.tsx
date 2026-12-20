import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { createDailyReportIdentity } from '@orot/domain';
import {
  createManualHistoryRepository,
  createRecordRepository,
} from '@orot/storage';
import {
  DailyReportSourceLinks,
  dailyReportSourceAvailability,
  hasDailyReportCitations,
} from '../DailyReportSourceLinks';
import { createDailyReportSourceResolver } from '../dailyReportSources';
import type { createDailyReportFeature } from '../dailyReportFeature';
import { dailyReportSupplementSources } from '../dailyReportSupplement';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import type { AiFeatureLocalData } from '../localData';
import { createSummaryArtifactDiscovery } from '../summaryArtifactDiscovery';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { savedDaily } from '../testSupport/dailyPhotoSaveFixture';
import {
  conversationDailyReportText,
  dailyReportPresentation,
} from '../conversationDailyReportText';
import { DailyReportSavedSection } from '../DailyReportSavedSection';
import { calendarTestObservation } from '../testSupport/dailyReportCalendarTestFixture';

type Feature = ReturnType<typeof createDailyReportFeature>;

/** A saved description can offer a source check, but only a re-proven
 * protected original can appear as a selectable link. */
test('a legacy Daily photo line stays as written and does not become a source link', async () => {
  const run = await savedDaily('손등의 붉은 부위');
  try {
    const saved = await run.storage.lookup(run.identity);
    expect(saved.status).toBe('saved');
    if (saved.status !== 'saved') return;
    const line = saved.report.supportedContext.find(claim =>
      claim.text.includes('손등의 붉은 부위'),
    );
    expect(line?.text).toMatch(/^대화 사진 · 첨부일 2035-01-01/);
    // Reopening the saved report keeps the same line.
    const again = await run.storage.lookup(run.identity);
    expect(JSON.stringify(again)).toContain(JSON.stringify(line!.text));

    // The report's other sources still open, and the photo is not one of them.
    const registry = new LocalEvidenceReferenceRegistry();
    const database = run.f.archive;
    const repository = createRecordRepository(database);
    // The same local data subset the saved Overview report fixture uses.
    const data = {
      repository: {
        readRecord: (kind: 'health_observation', id: string) =>
          repository.get(kind, id),
      },
      loadStaleArtifacts: async () => [],
      loadMemoryRecords: async () => [],
      manualHistory: createManualHistoryRepository(database),
      findIdentifiers: async () => [calendarTestObservation.id],
    } as unknown as AiFeatureLocalData;
    const discovery = createSummaryArtifactDiscovery({
      database: run.f.archive,
      storage: createSymptomSummaryStorage(run.f.archive),
      data,
      registry,
    });
    Object.assign(data, { summaryArtifactDiscovery: async () => discovery });
    const resolve = createDailyReportSourceResolver({
      data: async () => data,
      registry,
      report: { lookup: run.storage.lookup } as unknown as Feature,
    });
    const opened = await resolve(
      run.identity,
      saved.runId,
      saved.revision,
      new AbortController().signal,
    );
    expect(opened.status).toBe('current');
    expect(JSON.stringify(opened)).not.toMatch(/conversation_image|meal/);

    // A photo claim may launch the resolver, but only a current stored source
    // mapping may turn it into a link. Notices are never candidates.
    const supplementOnly = {
      observations: [],
      supportedContext: saved.report.supportedContext.filter(claim =>
        claim.sourceReferences.some(ref =>
          dailyReportSupplementSources.has(ref.source),
        ),
      ),
    };
    expect(supplementOnly.supportedContext).toContainEqual(line);
    expect(hasDailyReportCitations(saved.report)).toBe(true);
    expect(hasDailyReportCitations(supplementOnly)).toBe(false);
    expect(dailyReportSourceAvailability(supplementOnly)).toBe(
      'verify-supplemental',
    );
    const photoReads = run.f.read.mock.calls.length;
    const view = await render(
      <DailyReportSourceLinks
        identity={run.identity}
        runId={saved.runId}
        revision={saved.revision}
        resolve={resolve}
        onOpen={jest.fn()}
        onStale={jest.fn()}
        sourceAvailable={hasDailyReportCitations(saved.report)}
        testIDPrefix="daily-legacy-photo"
      />,
    );
    try {
      await fireEvent.press(screen.getByTestId('daily-legacy-photo-sources'));
      await waitFor(() =>
        expect(screen.queryByTestId('daily-legacy-photo-sources')).toBeNull(),
      );
      expect(screen.queryByText(line!.text)).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(run.f.read).toHaveBeenCalledTimes(photoReads);
    } finally {
      await view.unmount();
    }
  } finally {
    run.f.close();
  }
});

/** A focused report keeps the photo and omission notice. Meal sources stay
 * available, but the body displays the app-owned nutrition finding, not a menu log. */
test('the saved screen and Overview show the photo, local nutrition and omission notice', async () => {
  const run = await savedDaily('손등의 붉은 반점', undefined, {
    meal: true,
    missingPhoto: true,
  });
  try {
    const saved = await run.storage.lookup(run.identity);
    expect(saved.status).toBe('saved');
    if (saved.status !== 'saved') return;
    expect(saved.report.focusedPresentation).toBe(true);
    const lines = saved.report.supportedContext
      .filter(claim =>
        claim.sourceReferences.some(ref =>
          dailyReportSupplementSources.has(ref.source),
        ),
      )
      .map(claim => claim.text);
    expect(lines).toEqual([
      expect.stringMatching(/오늘 기록한 식단.*열량 300 kcal/),
      expect.stringMatching(/^대화 사진 · 첨부일 2035-01-01.*손등의 붉은 반점/),
      expect.stringMatching(/^사진 1장/),
    ]);
    const meal = saved.report.observations.find(claim =>
      claim.sourceReferences.some(ref => ref.source === 'meal'),
    );
    expect(meal?.text).toContain('김치찌개');
    expect(
      saved.report.supportedContext.find(claim => claim.text === lines[0])
        ?.sourceReferences,
    ).toEqual(meal?.sourceReferences);
    expect(conversationDailyReportText(saved)).not.toMatch(/김치찌개|300 kcal/);
    const view = await render(
      <DailyReportSavedSection
        saved={saved}
        feature={{ lookup: run.storage.lookup } as never}
        onChat={jest.fn()}
        onStale={jest.fn()}
      />,
    );
    const savedScreen = JSON.stringify(view.toJSON());
    const overview = JSON.stringify(dailyReportPresentation(saved));
    for (const line of lines) {
      expect(savedScreen).toContain(JSON.stringify(line).slice(1, -1));
      expect(overview).toContain(JSON.stringify(line).slice(1, -1));
    }
    for (const body of [savedScreen, overview])
      expect(body).not.toContain('김치찌개');
    await view.unmount();
  } finally {
    run.f.close();
  }
});

test('a supplemental-only prose claim does not reveal a source launcher or alert without a verified link', async () => {
  const resolve = jest.fn(async () => ({
    status: 'current' as const,
    sources: [],
    presentation: { statistics: [], directSources: [], otherSources: [] },
    presentationOwnerCurrent: undefined,
  }));
  const view = await render(
    <DailyReportSourceLinks
      identity={createDailyReportIdentity('2035-01-01', 'UTC')}
      runId="synthetic-supplement-only"
      revision={1}
      resolve={resolve}
      onOpen={jest.fn()}
      onStale={jest.fn()}
      sourceAvailable="verify-supplemental"
      testIDPrefix="daily-unverified"
    />,
  );
  try {
    await waitFor(() => expect(resolve).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('daily-unverified-sources')).toBeNull();
    expect(
      screen.queryByTestId('daily-unverified-individual-member-0'),
    ).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  } finally {
    await view.unmount();
  }
});
