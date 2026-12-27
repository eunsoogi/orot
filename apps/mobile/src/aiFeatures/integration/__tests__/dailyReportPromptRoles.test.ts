import { withDailyReadGuidance } from '../dailyReportModelPrompt';
import { buildDailyReportModelRequest } from '../dailyReportModelRequest';

test('Daily states who renders the facts without priming a particular selection', () => {
  const facts = [
    { text: 'Synthetic approved guidance', role: 'guidance' as const },
    { text: 'Synthetic observation: 72 count/min', role: 'evidence' as const },
  ];
  const { messages, responseFormat } = buildDailyReportModelRequest({
    facts,
    selected: { provider: { capabilities: { structuredOutput: true } } },
  });
  const system = messages[0];
  if (system?.role !== 'system') throw new Error('Missing Daily instructions');
  expect(system).toMatchObject({
    role: 'system',
    content: expect.stringContaining(
      'The app shows values, units, dates, times and sources; do not repeat them.',
    ),
  });
  expect(system.content).not.toContain('evidenceIndexes');
  expect(system.content).not.toContain('Format example');
  expect(system.content).not.toContain('cite each paragraph');
  expect(system.content).not.toContain('Synthetic');
  expect(messages[1]).toEqual({
    role: 'user',
    content: JSON.stringify({
      facts: facts.map((fact, index) => ({ index, ...fact })),
    }),
  });
  expect(responseFormat?.schema).toMatchObject({ required: ['indexes'] });
});

test('tool guidance is present only on an exact open offer without changing the base authority', () => {
  const request = buildDailyReportModelRequest({
    facts: [{ text: 'synthetic measurement', role: 'evidence' }],
  });
  const closed = withDailyReadGuidance(request.messages, 0);
  expect(closed).toBe(request.messages);
  expect(JSON.stringify(closed)).not.toContain('Use offered reads');
  const open = withDailyReadGuidance(request.messages, 1);
  expect(open[0]).toMatchObject({
    role: 'system',
    content: expect.stringContaining('within the report window'),
  });
  expect(open.slice(1)).toEqual(closed);
  expect(JSON.stringify(closed)).not.toContain('Use offered reads');
});
