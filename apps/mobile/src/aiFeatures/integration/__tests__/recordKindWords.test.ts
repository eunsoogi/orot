import { chunkStructuredRecord, type StructuredRecordKind } from '@orot/rag';
import { isRecordKind, parseRecord, type RecordKind } from '@orot/storage';
import * as civilTime from '../../../i18n/civilTime';
import { dailyReportFacts } from '../dailyReportFacts';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { isEarlierMaterialForm, materialValues } from '../materialValues';
import { buildPersonalEvidence } from '../personalEvidence';
import { readableSourceTime } from '../readablePromptRows';
import { expectAppWords } from '../testSupport/earlyMorningRecords';
import { entry } from '../testSupport/personalEvidenceTestSupport';

// Every moment here is on the next local day.
const at = '2026-12-22T21:30:00.000Z';
const until = '2026-12-22T21:45:00.000Z';
const local = '2026년 12월 23일 06:30';
const localUntil = '2026년 12월 23일 06:45';
const base = {
  effectiveAt: at,
  recordedAt: at,
  ingestedAt: at,
  provenance: { origin: 'user_reported', sourceRecordIds: [] },
  reviewState: { status: 'unreviewed' },
};
const imported = {
  ...base,
  endedAt: until,
  provenance: {
    origin: 'imported',
    sourceRecordIds: [],
    source: { system: 'healthkit' },
  },
};
const observation = (observationKind: string, concept: string, value: object) =>
  [
    'health_observation',
    { ...imported, observationKind, concept, value },
  ] as const;
const quantity = (amount: number, unit: string) => ({
  kind: 'quantity',
  amount,
  unit,
});
const question = { ...base, questionText: '합성 질문?', priority: 'routine' };

/** Records of every kind that evidence search can hand to a model, with each
 * moment, unit and length of time that the kind can hold. */
const records: readonly (readonly [RecordKind, object, string?])[] = [
  [
    'appointment',
    {
      ...base,
      status: 'scheduled',
      endsAt: until,
      reason: '합성 이유',
      calendarEventIdentifier: 'synthetic-event',
      calendarEventSnapshot: {
        title: '합성 진료',
        timeZoneIdentifier: 'Asia/Seoul',
        isAllDay: false,
        occurrenceDate: at,
        isDetached: false,
        recurrenceRules: [],
      },
    },
  ],
  [
    'encounter',
    { ...base, encounterKind: 'outpatient', endedAt: until, summary: '합성' },
  ],
  [
    'symptom_entry',
    { ...base, description: '합성 증상', severity: 3, status: 'active' },
    '"정도":"3/10"',
  ],
  observation('measurement', 'heart_rate', quantity(78, 'count/min')),
  observation('measurement', 'step_count', quantity(5400, 'count')),
  observation('measurement', 'workout_duration', quantity(95, 'min')),
  // A laboratory keeps the unit that it wrote.
  [...observation('measurement', '합성 혈당', quantity(98, 'mg/dL')), 'mg/dL'],
  observation('other', '합성 검사', { kind: 'text', text: '음성' }),
  observation('diagnosis', '합성 진단', { kind: 'boolean', value: true }),
  [
    'medication_assertion',
    {
      ...base,
      assertionKind: 'prescribed',
      medicationName: '합성 알약',
      dosageInstruction: '합성 지시',
      endsAt: until,
    },
  ],
  [
    'medication_definition',
    {
      ...imported,
      endedAt: undefined,
      medicationConceptIdentifier: 'synthetic-concept',
      displayText: '합성 시럽',
      generalForm: 'liquid',
      isArchived: false,
      hasSchedule: true,
    },
  ],
  [
    'dose_event',
    {
      ...imported,
      eventKind: 'observed',
      medicationDefinitionId: 'synthetic-definition',
      scheduledAt: at,
      observationStatus: 'taken',
      dose: { amount: 5, unit: 'mL' },
    },
    '"unit":"mL"',
  ],
  ['visit_question', { ...question, evidenceSpanIds: [] }],
  [
    'visit_question_record',
    {
      ...question,
      priority: undefined,
      appointmentId: 'synthetic-appointment',
      questionId: 'synthetic-question',
      questionRevision: 'synthetic-revision',
      revision: 1,
      sourceMethod: 'manual_confirmed',
      editOrigin: 'manual_confirmation',
      answer: '합성 답변',
    },
  ],
  [
    'visit_brief',
    {
      ...base,
      encounterId: 'synthetic-encounter',
      summary: '합성 요약',
      questionIds: [],
      evidenceSpanIds: ['synthetic-span'],
      medicationAssertionIds: [],
    },
  ],
];
const rows = records.map(([kind, record, kept], index) => {
  const stored = JSON.parse(
    JSON.stringify({ id: `synthetic-${index}`, ...record }),
  );
  const value = entry(kind, parseRecord(kind, stored));
  const concept = (record as { concept?: string }).concept;
  return [concept ? `${kind} of ${concept}` : kind, value, kept] as const;
});

beforeEach(() =>
  jest.spyOn(civilTime, 'deviceTimeZone').mockReturnValue('Asia/Seoul'),
);
afterEach(() => jest.restoreAllMocks());

test('the list holds every record kind except what others wrote', () => {
  const listed = new Set(records.map(([kind]) => kind));
  for (const kind of ['source_record', 'evidence_span', 'transcript_segment'])
    expect(isRecordKind(kind) && listed.has(kind)).toBe(false);
  expect(listed.size).toBe(10);
});

test.each(rows)(
  '%s reaches a model in the words of the app',
  (_, row, kept) => {
    const registry = new LocalEvidenceReferenceRegistry();
    const chunked = !row.kind.startsWith('visit');
    const { items } = buildPersonalEvidence({
      records: [row],
      persistedChunks: chunked
        ? [
            chunkStructuredRecord(
              row.kind as StructuredRecordKind,
              row.record as never,
            ),
          ]
        : [],
      staleArtifacts: [],
      registry,
    } as unknown as Parameters<typeof buildPersonalEvidence>[0]);
    const { content, effectiveTime } = items[0]!;
    // The checks of the app still read what is stored.
    const typed = materialValues(content);
    expect(content.includes(local)).toBe(typed.includes(at));
    expect(content.includes(localUntil)).toBe(typed.includes(until));
    // Some kinds give the start only next to their text.
    expect(readableSourceTime(effectiveTime)).toBe(effectiveTime && local);
    expect(content).toContain(kept ?? '');
    expectAppWords(content);
    expect(isEarlierMaterialForm(content)).toBe(false);
  },
);

const daily = rows.filter(([, { kind }]) =>
  [
    'appointment',
    'symptom_entry',
    'dose_event',
    'health_observation',
    'medication_assertion',
    'medication_definition',
  ].includes(kind),
);
test.each(daily)('a Daily Summary fact of %s has them too', (_, row) => {
  const [fact] = dailyReportFacts(
    [row],
    [
      {
        source: row.kind,
        recordId: row.record.id,
        occurrence: { startInclusive: at, endExclusive: until },
        ingestedAt: at,
        revision: 'synthetic-revision',
      },
    ] as unknown as Parameters<typeof dailyReportFacts>[1],
    'Asia/Seoul',
  );
  for (const text of [fact!.text, fact!.modelText]) {
    expect(text).toContain(local);
    expectAppWords(text);
  }
});
