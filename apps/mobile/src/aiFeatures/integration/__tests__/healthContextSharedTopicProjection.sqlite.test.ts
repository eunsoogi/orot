import { createRecordRepository } from '@orot/storage';
import {
  healthObservation,
  medicationDefinition,
} from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { fillHealthQuantityDayTotals } from '../../../healthEvidence/healthContext/quantityDayFill';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { jsonByteLength } from '../evidenceUtils';
import { localData } from '../testSupport/featureServiceFixtures';
import { summaryPeriodTools } from '../summaryWindowTool';
import {
  call,
  fixture,
  quantityStatement,
  request,
  window,
} from '../testSupport/healthContextSharedTopicFixture';

function summary(
  f: Awaited<ReturnType<typeof fixture>>,
  current?: () => boolean,
) {
  const registry = new LocalEvidenceReferenceRegistry();
  const tools = summaryPeriodTools(
    localData([]).data,
    registry,
    createHealthContextReader(f.database),
    window,
    window.toExclusive,
    window.timeZone,
    current,
  );
  return { ...tools, registry };
}

test('a shared Summary read discloses omissions but keeps full sources and exact revisions', async () => {
  const f = await fixture();
  try {
    // Cross all three compact thresholds by one. The scheduled medication
    // with recorded doses must survive independently of the optional catalog.
    const records = createRecordRepository(f.database);
    for (let i = 0; i < 7; i++)
      await records.put('medication_definition', {
        ...medicationDefinition('optional-' + i, window.fromInclusive),
        hasSchedule: false,
      });
    const symptom = await records.get('symptom_entry', 'symptom');
    for (let i = 0; i < 4; i++)
      await records.put('symptom_entry', { ...symptom!, id: 'extra-' + i });
    await records.put('health_observation', {
      ...healthObservation('steps-third', 'step_count', '2026-10-03T03:00:00Z'),
      ingestedAt: window.toExclusive,
    });
    const ordinary = JSON.parse(
      (await call(f.database, {}, { shared: true })).json,
    );
    const expected = await call(
      f.database,
      {},
      { shared: false, feature: 'disease' },
    );
    const fill = await fillHealthQuantityDayTotals(f.database, {
      now: '2026-10-21T00:00:00Z',
      timeZone: window.timeZone,
    });
    expect(fill.storedDays).toBeGreaterThan(0);
    const { bound, registry } = summary(f);
    f.reset();
    f.intercept(async sql => {
      if (sql.includes(quantityStatement))
        expect(sql).toContain('health_quantity_day_totals');
    });
    const result = await bound.tool.search(request({}));
    if ('status' in result) throw new Error('Expected summary evidence.');
    expect(f.counts).toMatchObject({ transactions: 1, quantityStatements: 1 });
    expect(result.items).toHaveLength(5);
    const references = result.items.map(item => registry.resolve(item));
    expect(JSON.stringify({ result, references })).toBe(expected.json);
    expect(references).toEqual(ordinary.references);
    const facts = result.items.map(item =>
      JSON.parse(item.content.slice('health_context: '.length)),
    );
    expect(facts[0]).toMatchObject({
      omittedCatalogOnlyProfiles: 1,
      medications: expect.arrayContaining([
        expect.objectContaining({ taken: 1, skipped: 1 }),
      ]),
    });
    expect(facts[2].omittedSensorSeriesByConcept).toEqual([
      { concept: 'step_count', count: 1 },
    ]);
    expect(facts[4]).toMatchObject({
      omittedRecentSymptomEntries: 1,
      symptoms: { entryCount: 5 },
    });
    expect(JSON.stringify(ordinary.result)).not.toMatch(
      /omitted(SensorSeriesByConcept|CatalogOnlyProfiles|RecentSymptomEntries)/,
    );
    expect(jsonByteLength(result)).toBeLessThan(
      jsonByteLength(ordinary.result),
    );
    const source = await registry.readSource(
      result.items[4]!,
      new AbortController().signal,
    );
    if (
      source.status !== 'available' ||
      source.document.sourceKind !== 'health_context_period'
    )
      throw new Error('Expected full period source.');
    expect(source.document.report.symptoms.latest).toHaveLength(5);
    expect(f.counts.transactions).toBe(1);
    // Admission uses the actual compact batch, including coverage and aliases.
    for (const delta of [0, -1]) {
      const limits = { maxPayloadBytes: jsonByteLength(result) + delta };
      const actual = await summary(f).bound.tool.search(request({}, limits));
      if ('status' in actual)
        throw new Error('Expected bounded summary evidence.');
      expect(actual.items).toHaveLength(5 + delta);
      expect(actual.coverage[0]!.gaps).toEqual(
        delta
          ? [
              'period_detail_exceeds_payload_limit_choose_fewer_topics_or_summary',
            ]
          : [],
      );
    }
  } finally {
    f.close();
  }
});

test.each(['retired', 'cancelled', 'changed'] as const)(
  'a %s Summary read does not admit a period or register evidence',
  async mode => {
    const f = await fixture();
    try {
      let active = true;
      const controller = new AbortController();
      const { bound, registry, retrievalFailed } = summary(f, () => active);
      const add = jest.spyOn(registry, 'add');
      f.intercept(async (sql, tx) => {
        if (!sql.includes(quantityStatement)) return;
        if (mode === 'retired') active = false;
        if (mode === 'cancelled') controller.abort();
        if (mode === 'changed')
          await tx.execute('DELETE FROM health_observations');
      });
      await expect(
        bound.tool.search(request({}, { signal: controller.signal })),
      ).rejects.toThrow(
        mode === 'changed' ? 'changed during aggregation' : mode,
      );
      expect(add).not.toHaveBeenCalled();
      expect(bound.admittedWindow()).toBeUndefined();
      expect(retrievalFailed()).toBe(mode !== 'cancelled');
      expect(f.counts).toMatchObject({
        transactions: 1,
        quantityStatements: 1,
      });
    } finally {
      f.close();
    }
  },
);
