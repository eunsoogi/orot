import '../../../test-support/mocks/conversationExecution';
import * as protection from '../../encounterReview/localEncounterProtection';
import * as canonical from '../../storage/canonicalEvidenceOwner';
import {
  bindCatalogRowOwner,
  bindFullRecordsDailyTap,
  carryCatalogRowOwner,
  dailySourceProtection,
} from '../../generatedReports/catalogRowOwner';
import { readSavedDailyDetail } from '../../generatedReports/readSavedDailyDetail';
import { createSavedDailyRecordsSource } from '../../generatedReports/savedDailyRecordsSource';
import { createGeneratedReportReader } from '../../generatedReports/readers';
import { createSummaryArtifactDiscovery } from '../../aiFeatures/integration/summaryArtifactDiscovery';
import { createSymptomSummaryStorage } from '../../storage/symptomSummaryStorage';
import {
  dailyArtifactFixture,
  identity,
} from '../overview/testSupport/overviewDailyArtifactTestFixture';
import { reportObservation } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import {
  seedLegacyDailyOriginal,
  exactDailyFixtureState,
} from '../testSupport/legacyDailyOriginalFixture';

async function savedFixture() {
  const fixture = await dailyArtifactFixture();
  try {
    const started = fixture.services.dailyReport.start(identity, {
      kind: 'reuse_or_generate',
    });
    if (started.status !== 'started')
      throw new Error('Daily fixture request refused.');
    await started.result;
    const reader = createGeneratedReportReader(fixture.database);
    const row = (await reader.list()).find(
      item => item.kind === 'daily_report',
    );
    const saved = await fixture.reportStorage.lookup(identity);
    if (!row || saved.status !== 'saved')
      throw new Error('Missing canonical saved Daily fixture.');
    return { fixture, row, saved };
  } catch (error) {
    fixture.close();
    throw error;
  }
}

test('a canonically superseded Daily body remains metadata-only', async () => {
  const { fixture, row, saved } = await savedFixture();
  try {
    bindCatalogRowOwner(row, () => true);
    bindFullRecordsDailyTap(row, fixture.database);
    const started = fixture.services.dailyReport.start(identity, {
      kind: 'revise',
      expectedRunId: saved.runId,
    });
    if (started.status !== 'started')
      throw new Error('Successor request not admitted.');
    await started.result;
    expect(await fixture.reportStorage.lookup(identity)).toMatchObject({
      status: 'saved',
      runId: 'synthetic-run-2',
    });
    const historical = await readSavedDailyDetail(
      fixture.database,
      row,
      () => true,
      true,
      () => true,
    );
    expect(historical?.dailyReport).toBeDefined();
    expect(historical?.savedDailySources?.savedSources?.length).toBeGreaterThan(
      0,
    );
    expect(historical?.savedDailySource).toBeUndefined();
  } finally {
    fixture.close();
  }
});

test('original legacy malformed source metadata preserves the Daily body, but a later unreceipted rewrite does not', async () => {
  const { fixture, row } = await savedFixture();
  try {
    bindCatalogRowOwner(row, () => true);
    bindFullRecordsDailyTap(row, fixture.database);
    const active = await readSavedDailyDetail(
      fixture.database,
      row,
      () => true,
      false,
      () => true,
    );
    expect(active?.savedDailySource).toBeDefined();
    const id = await seedLegacyDailyOriginal(
      fixture.database,
      row.id,
      'lineage',
    );
    const reader = createGeneratedReportReader(fixture.database);
    const legacy = (await reader.list()).find(item => item.id === id);
    expect(legacy).toMatchObject({ unavailable: false });
    if (!legacy) throw new Error('Missing original legacy fixture');
    bindCatalogRowOwner(legacy, () => true);
    bindFullRecordsDailyTap(legacy, fixture.database);
    const untouched = await exactDailyFixtureState(fixture.database, id);
    const body = await readSavedDailyDetail(
      fixture.database,
      legacy,
      () => true,
      false,
      () => true,
    );
    expect(body?.dailyReport).toBeDefined();
    expect(body?.savedDailySources?.savedSources?.length).toBeGreaterThan(0);
    expect(body?.savedDailySource).toBeUndefined();
    expect(await exactDailyFixtureState(fixture.database, id)).toEqual(
      untouched,
    );
    await fixture.database.execute(
      "UPDATE symptom_summary_runs SET result_json=json_set(result_json,'$.lineage[0].revision','another-invalid') WHERE id=?",
      [id],
    );
    const rewritten = await exactDailyFixtureState(fixture.database, id);
    expect(rewritten).toMatchObject({ sameTime: 1, marked: 1, receipt: 0 });
    expect((await reader.list()).find(item => item.id === id)).toMatchObject({
      unavailable: true,
    });
    expect(
      await readSavedDailyDetail(
        fixture.database,
        legacy,
        () => true,
        false,
        () => true,
      ),
    ).toBeNull();
    expect(await exactDailyFixtureState(fixture.database, id)).toEqual(
      rewritten,
    );
  } finally {
    fixture.close();
  }
});

test('a verified source ordinal is single-use, and replacing its exact record never opens the new value', async () => {
  const { fixture, row, saved } = await savedFixture();
  try {
    jest
      .spyOn(canonical, 'currentCanonicalEvidenceOwner')
      .mockReturnValue(fixture.database);
    jest
      .spyOn(protection, 'bindLocalProtectedDataGeneration')
      .mockImplementation(() => async current => current?.() !== false);
    const data: AiFeatureLocalData = {
      ...fixture.data,
      isCurrentDatabase: () => true,
      summaryArtifactDiscovery: async registry =>
        createSummaryArtifactDiscovery({
          database: fixture.database,
          storage: createSymptomSummaryStorage(fixture.database),
          data,
          registry,
        }),
    };
    const loadData = jest.fn(async () => data);
    const routing = createSavedDailyRecordsSource(
      fixture.database,
      { data: loadData },
      candidate => candidate === fixture.database,
    );
    const signal = new AbortController().signal;
    const resolved = await routing.resolve(
      identity,
      saved.runId,
      saved.revision,
      signal,
      'saved-source',
    );
    if (resolved.status !== 'current' || !resolved.sources[0])
      throw new Error('Expected exact original evidence.');
    const target = {
      turnId: row.id,
      createdAt: row.createdAt,
      savedDailyReport: {
        identity,
        runId: saved.runId,
        revision: saved.revision,
      },
    };
    const wrongRun = {
      ...target,
      savedDailyReport: { ...target.savedDailyReport, runId: 'foreign-run' },
    };
    expect(routing.claim(resolved.sources[0], wrongRun)).toBeUndefined();
    const selected = routing.claim(resolved.sources[0], target);
    expect(selected?.ordinal).toBe(0);
    if (!selected) throw new Error('Expected verified selected source.');
    expect(routing.claim(resolved.sources[0], target)).toBeUndefined();
    const before = loadData.mock.calls.length;
    const changed = carryCatalogRowOwner(selected, { target, ordinal: 1 });
    expect(dailySourceProtection(changed)).toBeUndefined();
    expect(await routing.open(changed, signal, () => true)).toBeUndefined();
    expect(loadData).toHaveBeenCalledTimes(before);
    await fixture.repository.put('health_observation', {
      ...reportObservation,
      value: { kind: 'quantity', amount: 99, unit: 'count/min' },
    });
    expect(await routing.open(selected, signal, () => true)).toBeUndefined();
    expect(loadData).toHaveBeenCalledTimes(before);
  } finally {
    jest.restoreAllMocks();
    fixture.close();
  }
});
