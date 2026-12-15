import type { EvidenceItem, TaskResponderInput } from '@orot/agent-runtime';
import { compactClosedMedicationMessages } from '../healthSummaryClosedMedication';
import { reference } from '../../../diseaseHypotheses/testSupport/taskTestSupport';

test('closed medication writer omits repeated name keys without changing a source row', () => {
  const observed = {
    name: '합성 복용약',
    source: 'healthkit_registration',
    taken: 1,
  };
  const medications = [
    observed,
    ...Array.from({ length: 24 }, (_, i) => ({
      name: `합성 등록 ${i + 1} ${'긴이름'.repeat(25)}`,
      source: 'healthkit_registration',
      taken: 0,
    })),
  ];
  const source: EvidenceItem = {
    ...reference,
    evidenceId: 'e5',
    content:
      'health_context: ' +
      JSON.stringify({
        topic: 'medications',
        period: {},
        limitations: [],
        medications,
      }),
  };
  const input: TaskResponderInput = {
    request: '건강 기록 요약',
    evidence: { items: [source], coverage: [], conflicts: [] },
  };
  const slots = Object.fromEntries(
    medications.map((_, i) => [
      `m${i}`,
      { type: 'string', enum: ['status', 'dose_history'] },
    ]),
  );
  const selector = { properties: slots, required: Object.keys(slots) };
  const schema = {
    properties: { recordSummaries: { properties: { e5: selector } } },
  };
  const [message] = compactClosedMedicationMessages(input, schema, source)!;
  if (message?.role !== 'user' || typeof message.content !== 'string')
    throw new Error('Expected a closed medication request.');
  const body = JSON.parse(message.content) as {
    medications: unknown[];
    medicationDefaults: Record<string, unknown>;
    medicationNameHead: string;
    medicationNameTail: string;
    id: string;
  };
  expect(body.medications[1]).toBe(1);
  expect(body.id).toBe('e5');
  expect(
    body.medications.map(row => {
      const override =
        typeof row === 'object' && row !== null && !Array.isArray(row)
          ? row
          : { name: row };
      const medication = { ...body.medicationDefaults, ...override };
      return {
        ...medication,
        name:
          typeof medication.name === 'number'
            ? body.medicationNameHead +
              medication.name +
              body.medicationNameTail
            : medication.name,
      };
    }),
  ).toEqual(medications);
  expect(
    compactClosedMedicationMessages(input, schema, { ...source }),
  ).toBeUndefined();
});
