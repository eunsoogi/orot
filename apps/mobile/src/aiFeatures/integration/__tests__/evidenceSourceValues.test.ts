import { MedicationAssertionSchema } from '@orot/domain';
import { presentEvidenceSource } from '../evidenceSourcePresentation';
import { visibleValue } from '../evidenceSourceValues';

test('keeps meaningful medication instructions in the readable original without local identifiers', () => {
  const record = MedicationAssertionSchema.parse({
    id: 'private-synthetic-medication',
    effectiveAt: '2035-01-01T00:00:00Z',
    recordedAt: '2035-01-01T00:00:00Z',
    ingestedAt: '2035-01-01T00:00:00Z',
    provenance: { origin: 'clinician_recorded', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
    assertionKind: 'prescribed',
    medicationName: '합성 약 이름',
    dosageInstruction: '원문에 적힌 합성 복용 안내',
    route: '원문에 적힌 합성 투여 경로',
  });
  const sections = presentEvidenceSource({
    sourceKind: 'personal_record',
    records: [{ kind: 'medication_assertion', record }],
  });
  expect(sections[0]?.rows).toEqual(
    expect.arrayContaining([
      { label: '약 이름', value: record.medicationName },
      { label: '복용 방법', value: record.dosageInstruction },
      { label: '투여 경로', value: record.route },
    ]),
  );
  expect(JSON.stringify(sections)).not.toContain(record.id);
});

test('shows normalized and original quantities together without serialization labels', () => {
  expect(
    visibleValue({
      kind: 'quantity',
      amount: 5.5,
      unit: 'mmol/L',
      sourceRepresentation: { status: 'available', amount: 99, unit: 'mg/dL' },
    }),
  ).toBe('5.5 mmol/L (출처에 기록된 값: 99 mg/dL)');
  expect(visibleValue(90000, 'recordingDurationMs')).toBe('1분 30초');
});

test('shows the measured quantity without an irrelevant original-display availability notice', () => {
  const sourceRepresentation = {
    status: 'unavailable',
    reason: 'healthkit_does_not_expose_original_display_unit',
  };
  expect(
    visibleValue({
      kind: 'quantity',
      amount: 72,
      unit: 'count/min',
      sourceRepresentation,
    }),
  ).toBe('72 count/min');
  expect(visibleValue(sourceRepresentation)).toBeUndefined();
});

function transcriptSections(
  audioRange: { startMs: number; endMs: number },
  recordingDurationMs = 125000,
) {
  const at = '2035-01-01T02:00:01.000Z';
  return presentEvidenceSource({
    sourceKind: 'personal_record',
    records: [
      {
        kind: 'transcript_segment',
        record: {
          id: 'synthetic-recording:segment:0:r1',
          transcriptId: 'synthetic-recording:segment:0',
          recordingSourceId: 'synthetic-recording',
          segmentOrdinal: 0,
          revision: 1,
          text: '합성 전사 문장',
          language: 'ko-KR',
          recordingDurationMs,
          audioRange,
          effectiveAt: at,
          recordedAt: at,
          ingestedAt: at,
          provenance: {
            origin: 'derived',
            sourceRecordIds: ['synthetic-recording'],
            source: {
              system: 'Apple Speech',
              sourceIdentifier: 'synthetic_transcriber',
              sourceVersion: 'synthetic',
            },
          },
          reviewState: { status: 'unreviewed' },
        },
      },
    ],
  });
}

test('a transcript source shows its place in the recording and the recording as its source', () => {
  const sections = transcriptSections({ startMs: 61000, endMs: 64500 });
  expect(sections[0]?.rows).toEqual(
    expect.arrayContaining([
      {
        label: '녹음 구간',
        value: '1:01–1:05',
        // Spoken in minutes and seconds, not as a clock time.
        accessibilityLabel: '1분 1초부터 1분 5초까지',
      },
      { label: '출처', value: '녹음' },
    ]),
  );
  expect(JSON.stringify(sections)).not.toContain('Apple Speech');
});

test('a transcript range past one hour shows hours', () => {
  const [section] = transcriptSections(
    { startMs: 3661000, endMs: 3725000 },
    3725000,
  );
  expect(section?.rows).toContainEqual({
    label: '녹음 구간',
    value: '1:01:01–1:02:05',
    accessibilityLabel: '1시간 1분 1초부터 1시간 2분 5초까지',
  });
  expect(section?.rows).toContainEqual({
    label: '녹음 길이',
    value: '1시간 2분 5초',
  });
});

test.each([
  [3_599_999, '59:59', '59분 59초'],
  [3_600_000, '1:00:00', '1시간'],
] as const)(
  'honors the exact hour boundary at %s ms',
  (startMs, clock, spoken) => {
    const [section] = transcriptSections(
      { startMs, endMs: 3_601_000 },
      3_601_000,
    );
    expect(section?.rows).toContainEqual({
      label: '녹음 구간',
      value: `${clock}–1:00:01`,
      accessibilityLabel: `${spoken}부터 1시간 1초까지`,
    });
  },
);

test('an elapsed span rounds outwards; a known zero stays zero', () => {
  const [section] = transcriptSections({ startMs: 5_025, endMs: 5_026 });
  expect(section?.rows).toContainEqual({
    label: '녹음 구간',
    value: '0:05–0:06',
    accessibilityLabel: '5초부터 6초까지',
  });
  expect(visibleValue(0, 'recordingDurationMs')).toBe('0초');
  expect(visibleValue(undefined, 'recordingDurationMs')).toBeUndefined();
});

test('only a transcript segment gets a recording range row', () => {
  const record = MedicationAssertionSchema.parse({
    id: 'private-synthetic-medication',
    effectiveAt: '2035-01-01T00:00:00Z',
    recordedAt: '2035-01-01T00:00:00Z',
    ingestedAt: '2035-01-01T00:00:00Z',
    provenance: { origin: 'clinician_recorded', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
    assertionKind: 'prescribed',
    medicationName: '합성 약 이름',
  });
  // A field that only transcript segments carry today.
  const withRange = {
    ...record,
    audioRange: { startMs: 61000, endMs: 64500 },
  };
  const [section] = presentEvidenceSource({
    sourceKind: 'personal_record',
    records: [{ kind: 'medication_assertion', record: withRange }],
  });
  expect(section?.rows.map(row => row.label)).not.toContain('녹음 구간');
  expect(JSON.stringify(section)).not.toContain('1:01');
});
