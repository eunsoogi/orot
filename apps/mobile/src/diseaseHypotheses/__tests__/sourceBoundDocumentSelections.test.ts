import { localSummaryOption } from '../../providers/testSupport/summaryOptions';
// Synthetic values only. An imported medical document excerpt in the private
// on-device Health Record Summary keeps the source-bound selection contract.
import type { TaskResponderInput } from '@orot/agent-runtime';
import type { JsonObject, JsonValue } from '@orot/model-runtime';
import { healthSummaryTaskForProvider } from '../partitionedSymptomSummaryTask';
import { reference } from '../testSupport/taskTestSupport';

const task = healthSummaryTaskForProvider(localSummaryOption);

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

function documentItem(
  evidenceId: string,
  fields: Partial<Record<string, unknown>> = {},
) {
  return {
    ...reference,
    evidenceId,
    sourceId: `source-${evidenceId}`,
    content:
      'medical_document: ' +
      JSON.stringify({
        title: 'synthetic-checkup.pdf',
        examDate: '2035-02-28',
        examDateStatus: 'user_confirmed',
        importedAt: '2035-03-10T09:00:00.000Z',
        lines: ['합성 검진 결과', '공복혈당 101 mg/dL', ''],
        ...fields,
      }),
  };
}

function inputWith(items: TaskResponderInput['evidence']['items']) {
  return {
    request: '건강 기록 요약',
    evidence: { items, coverage: [], conflicts: [] },
  } as TaskResponderInput;
}

const mixed = inputWith([measurements, documentItem('e2')]);

test('a returned document keeps the record selectors and adds a required document selection', () => {
  const schema = task.createResultSchema!(mixed) as JsonObject;
  expect(schema.required).toEqual(['recordSummaries', 'documentSummaries']);
  const properties = schema.properties as Record<string, JsonObject>;
  expect(Object.keys(properties.recordSummaries!.properties as object)).toEqual(
    ['e1'],
  );
  expect(properties.documentSummaries).toMatchObject({
    required: ['e2'],
    additionalProperties: false,
    properties: { e2: { enum: ['include', 'omit'] } },
  });
  // The prose-only fact checklist is not requested for this group.
  const text = JSON.stringify(task.createMessages(mixed));
  expect(text).toContain('source_bound_statistic_selections');
  expect(text).toContain('documentSummaries selects include or omit');
  expect(text).not.toContain('compact_labeled_facts');
});

test('an included document is shown verbatim and cited only to itself', () => {
  const result = task.validateResult(
    {
      recordSummaries: { e1: { q0: 'mean' } },
      documentSummaries: { e2: 'include' },
    },
    mixed,
  );
  if (result.status !== 'valid') throw new Error(result.status);
  const document = result.value.hypotheses.at(-1)!;
  expect(document.title).toBe('가져온 의료 문서: synthetic-checkup.pdf');
  expect(document.summary).toBe(
    '검사일 2035-02-28\n합성 검진 결과\n공복혈당 101 mg/dL',
  );
  expect(document.supportingEvidence.map(item => item.evidenceId)).toEqual([
    'e2',
  ]);
  expect(result.value.hypotheses).toHaveLength(2);
});

test('an omitted document adds no section; a date-unknown document says so', () => {
  const omitted = task.validateResult(
    {
      recordSummaries: { e1: { q0: 'mean' } },
      documentSummaries: { e2: 'omit' },
    },
    mixed,
  );
  if (omitted.status !== 'valid') throw new Error(omitted.status);
  expect(omitted.value.hypotheses).toHaveLength(1);

  const unknown = inputWith([
    documentItem('e1', { examDate: null, examDateStatus: 'unknown' }),
  ]);
  const only = task.validateResult(
    { recordSummaries: {}, documentSummaries: { e1: 'include' } },
    unknown,
  );
  if (only.status !== 'valid') throw new Error(only.status);
  expect(only.value.hypotheses[0]!.summary).toBe(
    '검사일 확인되지 않음\n합성 검진 결과\n공복혈당 101 mg/dL',
  );
});

test('incomplete, unknown or model-written document content is still rejected', () => {
  for (const value of <JsonValue[]>[
    { recordSummaries: { e1: { q0: 'mean' } } },
    {
      recordSummaries: { e1: { q0: 'mean' } },
      documentSummaries: { e2: 'include', e9: 'include' },
    },
    {
      recordSummaries: { e1: { q0: 'mean' } },
      documentSummaries: { e2: '공복혈당 99 mg/dL' },
    },
    {
      recordSummaries: { e1: { q0: 'mean' } },
      documentSummaries: { e2: 'include' },
      sections: [],
    },
  ])
    expect(task.validateResult(value, mixed).status).toBe('invalid');
  // Omitting the only source leaves nothing to show.
  expect(
    task.validateResult(
      { recordSummaries: {}, documentSummaries: { e1: 'omit' } },
      inputWith([documentItem('e1')]),
    ).status,
  ).toBe('invalid');
});

test('long excerpts keep whole leading lines within the section bound', () => {
  const long = inputWith([
    documentItem('e1', {
      lines: Array.from(
        { length: 80 },
        (_, index) => `합성 항목 ${index} 값 ${index} mg/dL`,
      ),
    }),
  ]);
  const result = task.validateResult(
    { recordSummaries: {}, documentSummaries: { e1: 'include' } },
    long,
  );
  if (result.status !== 'valid') throw new Error(result.status);
  const [section] = result.value.hypotheses;
  expect(section!.summary.length).toBeLessThanOrEqual(1200);
  expect(section!.summary.split('\n').at(-1)).toMatch(
    /^합성 항목 \d+ 값 \d+ mg\/dL$/,
  );
  expect(section!.uncertainty).toBe(
    '문서 발췌가 길어 앞부분 줄만 원문 그대로 표시했어요.',
  );
});

test('an unrecognized document envelope keeps the original fail-closed contract', () => {
  const malformed = inputWith([
    measurements,
    { ...documentItem('e2'), content: 'medical_document: {"title":1}' },
  ]);
  const schema = task.createResultSchema!(malformed) as JsonObject;
  expect(schema.required).not.toContain('recordSummaries');
});
