import { buildDailyReportModelRequest } from '../dailyReportModelRequest';
import { parseReportModelResponse } from '../dailyReportModelAnalysis';

test('the smallest Daily wire names index zero and cannot guess a shifted source', () => {
  const facts = [{ text: 'synthetic observation', role: 'evidence' as const }];
  const request = buildDailyReportModelRequest({
    facts,
    selected: { provider: { capabilities: { structuredOutput: true } } },
  });
  const [system, user] = request.messages;
  if (
    system?.role !== 'system' ||
    user?.role !== 'user' ||
    typeof user.content !== 'string'
  )
    throw Error('Expected the normal system and fact payload messages.');
  expect(system.content).toEqual(
    expect.stringContaining('supplied fact.index values'),
  );
  expect(system.content).toEqual(expect.stringContaining('including 0'));
  expect(system.content).not.toEqual(expect.stringContaining('indexes=1'));
  expect(JSON.parse(user.content)).toEqual({
    facts: [{ ...facts[0], index: 0 }],
  });
  expect(parseReportModelResponse({ indexes: [1] }, facts, true)).toBeNull();
  expect(parseReportModelResponse({ indexes: [0] }, facts, true)).toEqual({
    indexes: [0],
    analysis: [],
  });
});
