import { render } from '@testing-library/react-native';
import {
  createManualHistoryRepository,
  createRecordRepository,
} from '@orot/storage';
import {
  DailyReportSourceLinks,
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
import { dailyReportPresentation } from '../conversationDailyReportText';
import { DailyReportSavedSection } from '../DailyReportSavedSection';
import { calendarTestObservation } from '../testSupport/dailyReportCalendarTestFixture';

type Feature = ReturnType<typeof createDailyReportFeature>;

/** Opening Daily photo and meal lines is follow-up #3946. Until then a saved
 * report keeps the line as written, and the line never brings a source
 * button that could read as unavailable. */
test('a saved Daily photo line stays as written and never makes the source button unavailable', async () => {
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

    // A report cited only by photo, meal or notice lines draws no source
    // button at all, so "unavailable" can never appear for them.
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
    const view = await render(
      <DailyReportSourceLinks
        identity={run.identity}
        runId={saved.runId}
        revision={saved.revision}
        resolve={resolve}
        onOpen={jest.fn()}
        onStale={jest.fn()}
        sourceAvailable={hasDailyReportCitations(supplementOnly)}
      />,
    );
    expect(view.toJSON()).toBeNull();
  } finally {
    run.f.close();
  }
});

/** QA 67a1a6cd: a focused saved report kept only lines with a focus, so the
 * photo, meal and omission lines vanished from the saved screen and the
 * Overview. They stay visible as saved, with no source button of their own. */
test('the saved screen and the Overview keep the photo, meal and omission lines', async () => {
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
      expect.stringMatching(/^대화 사진 · 첨부일 2035-01-01.*손등의 붉은 반점/),
      expect.stringMatching(/김치찌개/),
      expect.stringMatching(/^사진 1장/),
    ]);
    const view = await render(
      <DailyReportSavedSection
        saved={saved}
        feature={{ lookup: run.storage.lookup } as never}
        onChat={jest.fn()}
        onStale={jest.fn()}
      />,
    );
    const screen = JSON.stringify(view.toJSON());
    const overview = JSON.stringify(dailyReportPresentation(saved));
    for (const line of lines) {
      expect(screen).toContain(JSON.stringify(line).slice(1, -1));
      expect(overview).toContain(JSON.stringify(line).slice(1, -1));
    }
    await view.unmount();
  } finally {
    run.f.close();
  }
});
