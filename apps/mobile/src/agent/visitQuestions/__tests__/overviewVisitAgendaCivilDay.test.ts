import { overviewVisitAgendaMessages } from '../overviewVisitAgendaMessages';
import { unsupportedDateOrValueKind } from '../questionFacts';
import { preparedContext } from '../testSupport/workflowFixtures';

const prefixMarker = 'Record topics [evidenceId,review,topic]: ';

function agenda(
  occurredAt: string,
  timeZone = 'Asia/Seoul',
  series = { concept: 'heart_rate', unit: 'count/min', amount: 78 },
) {
  const { amount, ...quantity } = series;
  const { evidence, appointmentContext } = preparedContext();
  const item = {
    ...evidence.batch.items[0]!,
    locator: { kind: 'health_context_period', topic: 'measurements' },
    content:
      'health_context: ' +
      JSON.stringify({
        topic: 'measurements',
        period: {
          fromInclusive: '2035-01-01T00:00:00.000Z',
          toExclusive: '2035-01-10T00:00:00.000Z',
          timeZone,
        },
        quantities: [
          {
            ...quantity,
            latest: { amount, occurredAt },
          },
        ],
      }),
  };
  const messages = overviewVisitAgendaMessages({
    request: 'Synthetic Visit binding',
    context: appointmentContext,
    evidence: { ...evidence.batch, items: [item] },
  });
  const line = messages?.[0]?.content
    .split('\n')
    .find(text => text.startsWith(prefixMarker));
  if (!line) throw new Error('Expected a bounded measurement topic');
  const [[, , topic]] = JSON.parse(line.slice(prefixMarker.length));
  return { item, line, latest: topic.quantities[0].latest };
}

// 08:08 in Seoul on 9 January is still 8 January in UTC.
test.each([
  ['Asia/Seoul', '2035-01-08T23:08:00.000Z', '2035-01-09'],
  ['America/New_York', '2035-01-09T02:08:00.000Z', '2035-01-08'],
  ['UTC', '2035-01-08T23:08:00.000Z', '2035-01-08'],
])(
  'shows the reading day in %s, and the unchanged check accepts it',
  (timeZone, occurredAt, day) => {
    const { item, line, latest } = agenda(occurredAt, timeZone);
    expect(latest).toEqual({ value: '78 count/min', date: day });
    expect(line).not.toContain(occurredAt);
    expect(
      unsupportedDateOrValueKind(`${day}에 잰 심박수 78회/분을 확인할까요?`, [
        item,
      ]),
    ).toBeUndefined();
  },
);

test('the check still refuses the UTC day of a reading from another local day', () => {
  const { item } = agenda('2035-01-08T23:08:00.000Z');
  expect(
    unsupportedDateOrValueKind('2035-01-08에 잰 심박수 78회/분을 볼까요?', [
      item,
    ]),
  ).toBe('date');
});

test('an evidence alias copied into prose is still refused as an unsupported number', () => {
  const { item } = agenda('2035-01-08T23:08:00.000Z');
  expect(
    unsupportedDateOrValueKind('가벼운 두통 기록(evidence-4) 확인', [item]),
  ).toBe('quantity_value');
});

test('a bare count is shown without a day, because the check refuses that pair', () => {
  const { item, latest } = agenda('2035-01-08T23:08:00.000Z', 'Asia/Seoul', {
    concept: 'steps',
    unit: 'count',
    amount: 4560,
  });
  expect(latest).toEqual({ value: '4560 count' });
  expect(
    unsupportedDateOrValueKind('최근 4560 걸음 기록을 볼까요?', [item]),
  ).toBeUndefined();
  expect(
    unsupportedDateOrValueKind('2035-01-09에 4560 걸음 기록을 볼까요?', [item]),
  ).toBe('date');
});
