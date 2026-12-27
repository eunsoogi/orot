import type { DailyReportSourceRecord } from '@orot/domain';
import { prepareDailyReportTaskEvidence } from '../dailyReportTaskEvidence';

test('Daily graph aliases retain exact current and baseline receipts without exposing local record IDs', async () => {
  const receipt = (recordId: string, at: string): DailyReportSourceRecord => ({
    source: 'health_observation',
    recordId,
    revision: 'revision-1',
    occurrence: { startInclusive: at },
    ingestedAt: at,
  });
  const current = receipt('local-private-today', '2035-01-01T03:00:00Z');
  const prior = {
    ...receipt('local-private-prior', '2034-12-29T04:00:00Z'),
    contextRole: 'personal_baseline' as const,
  };
  const records = [current, prior];
  const snapshot = { revision: 'daily-snapshot-1', records };
  const reprove = jest.fn(async () => snapshot);
  const result = prepareDailyReportTaskEvidence({
    snapshot,
    facts: [
      {
        fact: { text: 'Today measurement', role: 'evidence' },
        sources: [current],
      },
      {
        fact: { text: 'Comparison with prior measurements', role: 'evidence' },
        sources: [current, prior],
      },
      {
        fact: { text: 'Reviewed guidance', role: 'guidance' },
        sources: [current],
      },
    ],
    current: () => true,
    reprove,
  });
  if (!result) throw new Error('Expected a checked Daily evidence set.');
  const [today, history] = result.initialEvidence.items;
  expect(today!.effectiveTime).toBe(current.occurrence.startInclusive);
  expect(history!.effectiveTime).toBeNull();
  expect(result.facts.map(fact => fact.evidenceIds.length)).toEqual([1, 1, 0]);
  expect(JSON.stringify(result.initialEvidence)).not.toMatch(
    /local-private|revision-1|daily-snapshot-1/,
  );
  const signal = new AbortController().signal;
  expect(await result.revalidateEvidence([today!, history!], signal)).toBe(
    true,
  );
  expect(reprove).toHaveBeenCalledTimes(1);
  reprove.mockResolvedValueOnce({
    ...snapshot,
    records: [current, { ...prior, revision: 'replaced-history' }],
  });
  expect(await result.revalidateEvidence([history!], signal)).toBe(false);
  expect(
    await result.revalidateEvidence(
      [{ ...today!, evidenceId: 'forged' }],
      signal,
    ),
  ).toBe(false);
});

test('a deferred projection is selectable only after the graph admits the exact checked alias', async () => {
  const record: DailyReportSourceRecord = {
    source: 'health_observation',
    recordId: 'synthetic-source',
    revision: 'r1',
    occurrence: { startInclusive: '2035-01-01T00:00:00Z' },
    ingestedAt: '2035-01-01T00:00:00Z',
  };
  const snapshot = { revision: 'v1', records: [record] };
  const seed = prepareDailyReportTaskEvidence({
    snapshot,
    facts: [
      {
        fact: {
          text: 'Metadata only',
          role: 'evidence',
          undeliveredDocumentEvidence: true,
        },
        sources: [record],
      },
    ],
    current: () => true,
    reprove: async () => snapshot,
  });
  if (!seed) throw new Error('Missing seed');
  const task = { request: 'Synthetic report', evidence: seed.initialEvidence };
  expect(seed.factsForTask(task)[0]!.fact.undeliveredDocumentEvidence).toBe(
    true,
  );
  const projection = seed.registerProjection(0, 'Checked excerpt');
  if (!projection) throw new Error('Missing projection');
  expect(seed.registerProjection(0, 'Checked excerpt')).toBe(projection);
  expect(JSON.stringify(seed.factsForTask(task))).not.toContain(
    'Checked excerpt',
  );
  expect(seed.registerProjection(1, 'Out of scope')).toBeUndefined();
  const accepted = {
    ...task,
    evidence: { ...task.evidence, items: [projection] },
  };
  expect(seed.factsForTask(accepted)).toEqual([
    {
      fact: { text: 'Checked excerpt', role: 'evidence' },
      evidenceIds: [projection.evidenceId],
    },
  ]);
  const forged = {
    ...task,
    evidence: {
      ...task.evidence,
      items: [{ ...projection, content: 'Forged projection' }],
    },
  };
  expect(seed.factsForTask(forged)[0]!.evidenceIds).toEqual([]);
  expect(
    await seed.revalidateEvidence([projection], new AbortController().signal),
  ).toBe(true);
});
