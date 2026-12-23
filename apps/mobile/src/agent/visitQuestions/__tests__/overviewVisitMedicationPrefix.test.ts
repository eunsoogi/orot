import { overviewVisitAgendaMessages } from '../overviewVisitAgendaMessages';
import { preparedContext } from '../testSupport/workflowFixtures';

const legacyKinds = [
  'recorded_doses_in_period',
  'catalog_only',
  'user_confirmed_current_use',
  'prescription_only',
];
const label = 'C: literal "이름"\\nusing \\ double and 실제\n줄바꿈';
const prefixMarker = 'Record topics [evidenceId,review,topic]: ';

const row = (name: string, useEvidence: string) => ({ name, useEvidence });

function publishedMedicationTopic(
  records: readonly { name: string; useEvidence: string }[],
) {
  const { evidence, appointmentContext } = preparedContext();
  const original = evidence.batch.items[0]!;
  const messages = overviewVisitAgendaMessages({
    request: 'Synthetic Visit binding',
    context: appointmentContext,
    evidence: {
      ...evidence.batch,
      items: [
        {
          ...original,
          content:
            'health_context: ' +
            JSON.stringify({ topic: 'medications', medications: records }),
        },
      ],
    },
  });
  const line = messages?.[0]?.content
    .split('\n')
    .find(x => x.startsWith(prefixMarker));
  if (!line) throw new Error('Expected a bounded medication topic');
  const [[alias, review, topic]] = JSON.parse(line.slice(prefixMarker.length));
  expect({ alias, review }).toEqual({
    alias: original.evidenceId,
    review: original.reviewState,
  });
  return topic;
}

test('the four qualified statuses are separate and duplicate and escaped names are unchanged', () => {
  const original = [...legacyKinds, ...legacyKinds].map((useEvidence, index) =>
    row(index === 1 || index === 2 ? label : '약 ' + index, useEvidence),
  );
  const { topic, medicationsByUseEvidencePrefix: payload } =
    publishedMedicationTopic(original);
  expect(topic).toBe('medications');
  expect(payload.useEvidenceByPrefix).toEqual({
    'R:': legacyKinds[0],
    'C:': legacyKinds[1],
    'U:': legacyKinds[2],
    'P:': legacyKinds[3],
  });
  expect(
    payload.names.map((name: string) =>
      row(name.slice(2), payload.useEvidenceByPrefix[name.slice(0, 2)]),
    ),
  ).toEqual(original);
});

test('new or opaque states preserve the former row representation without reclassification', () => {
  const original = [...legacyKinds, 'different future owned state'].map(
    (useEvidence, index) => row('약 ' + index, useEvidence),
  );
  expect(publishedMedicationTopic(original)).toEqual({
    topic: 'medications',
    medicationsByColumn: {
      columns: ['name', 'useEvidence'],
      rows: original.map(({ name, useEvidence }) => [name, useEvidence]),
    },
  });
});

test('normal sparse inputs keep their original separate exact fields', () => {
  const original = [row(label, legacyKinds[1]!), row('약', legacyKinds[2]!)];
  expect(publishedMedicationTopic(original)).toEqual({
    topic: 'medications',
    records: original,
  });
});
