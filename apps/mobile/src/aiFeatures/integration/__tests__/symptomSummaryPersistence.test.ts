import { createSymptomSummaryPersistence } from '../symptomSummaryPersistence';
import { appendEarlierSummary } from '../testSupport/appendEarlierSummary';
import { localData } from '../testSupport/featureServiceFixtures';
import {
  healthContextFixture,
  signal,
} from '../testSupport/healthContextPersistenceFixture';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import type { DiseaseHypothesisAnalysis } from '../../../diseaseHypotheses/types';

type Fixture = Awaited<ReturnType<typeof healthContextFixture>>;
const row = { id: 'earlier', createdAt: '2026-10-05T00:00:00Z' };
const cited = (f: Fixture): DiseaseHypothesisAnalysis => ({
  ...f.saved.analysis,
  hypotheses: f.saved.analysis.hypotheses.map(section => ({
    ...section,
    supportingEvidence: [f.item],
  })),
});

test('an earlier summary reopens its original source in a fresh registry', async () => {
  const f = await healthContextFixture();
  try {
    const value = cited(f);
    await appendEarlierSummary({
      ...f,
      ...row,
      analysis: {
        ...value,
        omittedUnsupportedContent: true,
        incompleteEvidence: true,
        hypotheses: [
          {
            ...value.hypotheses[0]!,
            summary: '심박수 72 count/min 기록이 있어요.',
            uncertainty: '일부 기록만 확인했어요.',
          },
        ],
      },
    });
    const fresh = new LocalEvidenceReferenceRegistry();
    const { history } = createSymptomSummaryPersistence({
      registry: fresh,
      data: async () => ({ ...localData([]).data, readHealthContext: f.read }),
      storage: async () => f.storage,
    });
    const reopened = await history.read(row.id);
    expect(reopened?.hypotheses[0]?.uncertainty).toContain(
      '일부 기록만 확인했어요.',
    );
    expect(reopened?.omittedUnsupportedContent).toBe(true);
    expect(reopened?.incompleteEvidence).toBe(true);
    expect(reopened?.hypotheses).toHaveLength(1);
    expect(reopened?.savedSummary).toMatchObject({
      status: 'saved',
      sourceChanged: false,
    });
    expect(
      (
        await fresh.readSource(
          reopened!.hypotheses[0]!.supportingEvidence[0]!,
          signal,
        )
      ).status,
    ).toBe('available');
  } finally {
    f.close();
  }
});

test.each(['before capture', 'during write'] as const)(
  'a cited source that changes %s leaves no row behind',
  async phase => {
    const f = await healthContextFixture();
    try {
      const change = () =>
        f.repository.put('health_observation', {
          ...f.inside,
          value: { kind: 'quantity', amount: 81, unit: 'count/min' },
        });
      if (phase === 'before capture') await change();
      await expect(
        appendEarlierSummary({
          registry: f.registry,
          ...row,
          analysis: cited(f),
          storage: {
            async append(...args: Parameters<typeof f.storage.append>) {
              await change();
              return f.storage.append(...args);
            },
          },
        }),
      ).rejects.toThrow();
      expect(await f.storage.list()).toHaveLength(0);
    } finally {
      f.close();
    }
  },
);
