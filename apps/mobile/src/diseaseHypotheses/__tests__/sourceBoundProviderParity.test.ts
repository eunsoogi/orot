import {
  localSummaryOption,
  remoteSummaryOption,
} from '../../providers/testSupport/summaryOptions';
// Synthetic values only. The shared source-bound handler is active for every
// provider, with or without result partitions.
import type { TaskResponderInput } from '@orot/agent-runtime';
import type { JsonObject, JsonValue } from '@orot/model-runtime';
import { symptomSummaryTaskForProvider } from '../partitionedSymptomSummaryTask';
import { reference } from '../testSupport/taskTestSupport';

const measurements = {
  ...reference,
  evidenceId: 'e1',
  sourceId: 'source-1',
  content:
    'health_context: ' +
    JSON.stringify({
      topic: 'measurements',
      quantities: [
        {
          concept: 'blood_pressure_systolic',
          unit: 'mmHg',
          meanOfRecordedDailyMeans: 121,
        },
      ],
    }),
};
const study = {
  ...reference,
  evidenceId: 'e2',
  sourceId: 'public-2',
  sourceKind: 'external_medical' as const,
  content: 'Synthetic study about blood pressure measurement.',
};

function inputWith(
  items: TaskResponderInput['evidence']['items'],
  resultPartition?: TaskResponderInput['resultPartition'],
): TaskResponderInput {
  return {
    request: '질병 가능성 확인',
    ...(resultPartition ? { resultPartition } : {}),
    evidence: { items, coverage: [], conflicts: [] },
  };
}

const remote = symptomSummaryTaskForProvider(remoteSummaryOption);
const onDevice = symptomSummaryTaskForProvider(localSummaryOption);

test('a provider without partitions binds personal records the same way as the on-device personal group', () => {
  const unpartitioned = inputWith([measurements]);
  const partitioned = inputWith([measurements], {
    sourceKind: 'personal_record',
    index: 0,
    total: 1,
  });
  const value = { recordSummaries: { e1: { q0: 'mean' } } };
  const fromRemote = remote.validateResult(value, unpartitioned);
  const fromOnDevice = onDevice.validateResult(value, partitioned);
  if (fromRemote.status !== 'valid' || fromOnDevice.status !== 'valid')
    throw new Error('Expected bound summaries');
  expect(fromRemote.value.hypotheses).toEqual(fromOnDevice.value.hypotheses);
  const schema = remote.createResultSchema!(unpartitioned) as JsonObject;
  expect(schema.required).toEqual(['recordSummaries']);
});

test('mixed personal and public sources keep personal values bound and public prose public-only', () => {
  const mixed = inputWith([measurements, study]);
  const schema = remote.createResultSchema!(mixed) as JsonObject;
  expect(Object.keys(schema.properties as object)).toEqual(
    expect.arrayContaining(['recordSummaries', 'sections']),
  );
  const publicSection = {
    title: '혈압 측정 정보',
    summary: '공개 연구는 측정 방법을 설명해요.',
    supportingEvidence: ['e2'],
    contraryEvidence: [],
    uncertaintyNotes: [],
    missingData: [],
  };
  const valid = remote.validateResult(
    { recordSummaries: { e1: { q0: 'mean' } }, sections: [publicSection] },
    mixed,
  );
  if (valid.status !== 'valid') throw new Error(valid.status);
  expect(
    valid.value.hypotheses.map(section =>
      section.supportingEvidence.map(item => item.evidenceId),
    ),
  ).toEqual([['e1'], ['e2']]);
  for (const sections of <JsonValue[]>[
    [{ ...publicSection, supportingEvidence: ['e1'] }],
    [{ ...publicSection, supportingEvidence: ['e1', 'e2'] }],
    [{ ...publicSection, supportingEvidence: [] }],
  ])
    expect(
      remote.validateResult(
        { recordSummaries: { e1: { q0: 'mean' } }, sections },
        mixed,
      ).status,
    ).toBe('invalid');
});

test('a public-only partition is left to the wrapped prose task', () => {
  const schema = onDevice.createResultSchema!(
    inputWith([study], { sourceKind: 'external_medical', index: 1, total: 2 }),
  ) as JsonObject;
  expect(schema.required).not.toContain('recordSummaries');
});
