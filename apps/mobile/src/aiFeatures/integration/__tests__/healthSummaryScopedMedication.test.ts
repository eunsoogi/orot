import { fitsAnalysisContext } from '@orot/agent-runtime';
import { factorMedicationNameTail } from '../medicationPromptNameTail';
import {
  compactScopedMedicationSchema,
  scopedMedicationPrompt,
} from '../healthSummaryScopedMedication';

test('represents every scheduled row and its exact choices with one set of defaults', () => {
  const medicationFields = [
    'name',
    'source',
    'scheduleRegistered',
    'taken',
    'skipped',
    'doseText',
  ];
  const medications = Array.from({ length: 25 }, (_, index) =>
    index === 0
      ? ['Observed', 'current_user_confirmation', true, 1, 0, '10 mg']
      : [`Catalog ${index}`, 'healthkit_registration', true, 0, 0, null],
  );
  const projected = scopedMedicationPrompt('e5', 'e5', {
    topic: 'medications',
    medicationFields,
    medications,
  });
  expect(projected?.guide).toContain('mN=medications[N]');
  expect(projected?.guide).toContain('medicationDefaults');
  expect(projected?.guide).toContain(
    'period and limitation indexes are zero-based',
  );
  const facts = projected!.facts as {
    medicationDefaults: Record<string, unknown>;
    medications: Record<string, unknown>[];
  };
  expect(facts.medications).toHaveLength(25);
  expect(
    facts.medications.map(row => ({ ...facts.medicationDefaults, ...row })),
  ).toEqual(
    medications.map(row =>
      Object.fromEntries(
        medicationFields.map((name, column) => [name, row[column]]),
      ),
    ),
  );
  expect(
    scopedMedicationPrompt('another-id', 'e5', {
      medicationFields,
      medications,
    }),
  ).toBeUndefined();
});

test('keeps the exact original tuple and guide when sparse keys cost more', () => {
  const rows = Array.from({ length: 6 }, (_, index) => [
    'x',
    `unique-medication-${index}`,
    `unique-status-${index}`,
    index,
  ]);
  const facts = {
    medicationFields: [
      's',
      'specificMedicationIdentity',
      'specificMedicationStatus',
      'daysWithIndividuallyRecordedDose',
    ],
    medications: rows,
  };
  const result = scopedMedicationPrompt('e5', 'e5', facts);
  expect(result?.facts).toBe(facts);
  expect(result?.guide).toBe(
    'mN=medications[N] (zero-based); columns: medicationFields. Null is unknown; period and limitation indexes are zero-based.',
  );
});

test('fits the long catalog without dropping a name, dose, or ordinal selector', () => {
  const longTail = '긴이름'.repeat(25);
  const medicationFields = [
    'name',
    'source',
    'scheduleRegistered',
    'taken',
    'skipped',
    'doseText',
  ];
  const medications = [
    ['합성 관측 복약', 'healthkit_registration', true, 1, 0, '10 mg'],
    ...Array.from({ length: 24 }, (_, i) => [
      `합성 등록 ${i + 1} ${longTail}`,
      'healthkit_registration',
      true,
      0,
      0,
      null,
    ]),
  ];
  const exact = { topic: 'medications', medicationFields, medications };
  const result = scopedMedicationPrompt('e5', 'e5', exact)!;
  const {
    medicationNameTail,
    medicationNameHead,
    medicationDefaults,
    medications: rows,
  } = result.facts as {
    medicationNameTail: string;
    medicationNameHead?: string;
    medicationDefaults?: Record<string, unknown>;
    medications: (readonly unknown[] | Record<string, unknown>)[];
  };
  expect(medicationNameTail).toBe(' ' + longTail);
  expect(
    rows.map(row => {
      const cells = Array.isArray(row)
        ? [...row]
        : medicationFields.map(
            field =>
              ({ ...medicationDefaults, ...(row as Record<string, unknown>) })[
                field
              ],
          );
      if (Array.isArray(cells[0]) || typeof cells[0] === 'number')
        cells[0] =
          (medicationNameHead ?? '') +
          (Array.isArray(cells[0]) ? cells[0][0] : cells[0]) +
          medicationNameTail;
      return cells;
    }),
  ).toEqual(medications);
  expect(rows).toHaveLength(25);
  const slots = Object.fromEntries(
    medications.map((_, i) => [
      `m${i}`,
      {
        type: 'string',
        enum: ['status', 'dose_history'],
        description: `medications[${i}] status or dose history`,
      },
    ]),
  );
  const schema = compactScopedMedicationSchema(
    {
      type: 'object',
      properties: {
        recordSummaries: {
          type: 'object',
          properties: {
            e5: {
              type: 'object',
              properties: slots,
              required: Object.keys(slots),
            },
          },
        },
      },
    },
    'e5',
  );
  const wire = (facts: Record<string, unknown>, guide: string) => ({
    model: 'synthetic',
    maxOutputTokens: 1024,
    messages: [
      {
        role: 'system' as const,
        content:
          'Select schema values, cite exact IDs. Omit coverage notes. No claims or advice.',
      },
      {
        role: 'user' as const,
        content: JSON.stringify({
          facts,
          guide,
          periodIndex: 0,
          evidenceId: 'e5',
        }),
      },
    ],
    responseFormat: { name: 'workflow_result', schema },
  });
  expect(fitsAnalysisContext(wire(exact, 'original'), 4096, 4096)).toBe(false);
  expect(
    fitsAnalysisContext(wire(result.facts, result.guide), 4096, 4096),
  ).toBe(true);
});

test('does not replace unrelated names or repeat a unique label', () => {
  const meds = [['one'], ['two'], ['three']];
  expect(
    factorMedicationNameTail({ medicationFields: ['name'], medications: meds }),
  ).toBeUndefined();
});

test('keeps excluded names literal and round-trips Unicode head/tail and middle', () => {
  const tail = ' 🐈‍⬛긴이름'.repeat(6);
  const names = [
    '합성🐾 이름 1',
    '합성🐾 이름 2',
    '합성🐾 이름 3',
    '합성🐾 이름 😀',
    '합성🐾 이름 4',
    '합성🐾 이름 5',
    '합성🐾 이름 6',
    '합성🐾 이름 🦉',
  ].map(stem => stem + tail);
  const unrelated = '별도🐕 이름 ' + '완전히다른'.repeat(900) + tail;
  const leadingZero = '합성🐾 이름 01' + tail;
  const input = [...names, unrelated, leadingZero];
  const result = factorMedicationNameTail({
    medicationFields: ['name'],
    medications: input.map(name => [name]),
  })!;
  const { medicationNameHead, medicationNameTail, medications } = result as {
    medicationNameHead?: string;
    medicationNameTail: string;
    medications: unknown[][];
  };
  expect(medicationNameHead).toBe('합성🐾 이름 ');
  expect(medications[8]?.[0]).toBe(unrelated);
  expect(medications[9]?.[0]).toEqual(['01']);
  expect(
    medications.map(([name]) =>
      typeof name === 'number' || Array.isArray(name)
        ? (medicationNameHead ?? '') +
          (Array.isArray(name) ? name[0] : name) +
          medicationNameTail
        : name,
    ),
  ).toEqual(input);
});
