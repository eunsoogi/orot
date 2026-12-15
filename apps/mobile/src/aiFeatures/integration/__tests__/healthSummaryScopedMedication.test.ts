import { scopedMedicationPrompt } from '../healthSummaryScopedMedication';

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
