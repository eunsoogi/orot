import '../../../test-support/mocks/deviceKeychain';
import { pairRows } from '../../../test-support/pairRows';
import { removalTouchesPeriod } from '../../ragConversation/healthPeriodDeletionScope';
import {
  isValidMeasurementKinds,
  MEASUREMENT_TOPIC_PREFIX,
  normalizedMeasurementConceptSql,
  normalizeMeasurementConcept,
} from '../measurementPeriodTopic';
import { setup } from '../testSupport/conversationHistoryDisplayFixture';
import {
  captureMeasurementPeriodSource,
  makeMeasurementObservation as obs,
  measurementAt,
  measurementPeriodWindow,
} from '../testSupport/measurementPeriodFixture';
import {
  closedPeriodOwners,
  savePeriodInEveryOwner,
  setupPeriodOwners,
} from '../testSupport/measurementPeriodOwnersFixture';

const closedByEdit = [
  'generated_conversation',
  'generated_research',
  'generated_summary',
  'reviewed_memory',
  'voice_delivery',
];
// An edited record leaves a visit question as it is; a deleted one closes it.
const closedBy = {
  edited: closedByEdit,
  deleted: [...closedByEdit, 'visit_question'].sort(),
};
const names = [
  'serum_ferritin',
  'HbA1c',
  'γ-GTP',
  '당화혈색소',
  'Γ-GTP',
  'Ω-3 index',
  'ＡＳＴ',
  'Глюкоза',
  'Éosinophiles',
  'Ⅱ형 콜라겐',
];
const changes = ['edited', 'deleted'] as const;

async function closedAfter(
  records: readonly ReturnType<typeof obs>[],
  changed: ReturnType<typeof obs>,
  change: (typeof changes)[number],
) {
  const f = await setup();
  try {
    await f.db.execute('DELETE FROM health_observations');
    for (const record of records)
      await f.repository.put('health_observation', record);
    await setupPeriodOwners(f);
    await savePeriodInEveryOwner(f, await captureMeasurementPeriodSource(f));
    expect(await closedPeriodOwners(f)).toEqual([]);
    if (change === 'edited')
      await f.repository.put('health_observation', {
        ...changed,
        value: { ...changed.value, amount: 55 },
      });
    else await f.repository.delete('health_observation', changed.id);
    return await closedPeriodOwners(f);
  } finally {
    f.close();
  }
}

describe.each(changes)('a used measurement is %s', change => {
  const own = pairRows(names, changes).filter(([, how]) => how === change);
  test.each(own.map(([name]) => name))(
    '%s closes every saved result that used it',
    async name => {
      const record = obs('named-1', name, 42, 'U/L');
      expect(await closedAfter([record], record, change)).toEqual(
        closedBy[change],
      );
    },
  );

  test.each([0, 1])(
    'kind %i of a result that used two kinds closes it',
    async index => {
      const records = [
        obs('mass-1', 'body_mass', 65, 'kg'),
        obs('ferritin-1', 'serum_ferritin', 42, 'ng/mL'),
      ];
      expect(await closedAfter(records, records[index]!, change)).toEqual(
        closedBy[change],
      );
    },
  );
});

test('stored topics use the same letters and spaces as the SQL triggers', async () => {
  const f = await setup();
  try {
    for (const name of [
      ...names,
      ' Weight ',
      '\tWeight',
      'Weight\u00a0',
      '\u3000Γ-GTP ',
      'İnsülin',
      '\u212a',
      'BLOOD_PRESSURE_SYSTOLIC',
    ]) {
      const { rows } = await f.db.execute(
        `SELECT ${normalizedMeasurementConceptSql('?1')} AS concept`,
        [name],
      );
      expect(normalizeMeasurementConcept(name)).toBe(rows[0]?.concept);
    }
  } finally {
    f.close();
  }
});

// The topics are written out as SQLite spells them, not through the helper.
test.each([
  ['HbA1c', 'hba1c'],
  ['Γ-GTP', 'Γ-gtp'],
  ['Éosinophiles', 'Éosinophiles'],
  ['ＡＳＴ', 'ＡＳＴ'],
])('the in-memory removal check finds %s', (concept, stored) => {
  const row = {
    kind: 'health_observation' as const,
    observationKind: 'measurement',
    concept,
    numeric: true,
    effectiveAt: measurementAt,
  };
  const touches = (kind: string) =>
    removalTouchesPeriod(
      row,
      `${MEASUREMENT_TOPIC_PREFIX}${kind}`,
      measurementPeriodWindow,
    );
  expect(touches(stored)).toBe(true);
  expect(touches('body_mass')).toBe(false);
});

test('measurement kinds are valid only on a measurement period', () => {
  expect(isValidMeasurementKinds(['Γ-gtp'], 'measurements')).toBe(true);
  expect(isValidMeasurementKinds(['  '], 'measurements')).toBe(false);
  expect(isValidMeasurementKinds(['heart_rate'], 'sleep')).toBe(false);
});
