import {
  measureTurn,
  summarize,
} from '../testSupport/appleConversationTurns/appleTurnReport';
import { formatAppleTurnReport } from '../testSupport/appleConversationTurns/appleTurnReportFormat';

test('the report gives per-turn medians and per-request token parts', () => {
  const load = { loadAverage: [2, 2, 2] as const, busiest: [] };
  const turn = (round: number, finishedAt: number) =>
    measureTurn({
      scenario: 'ordinary',
      round,
      outcome: {
        status: 'answer',
        validatedAnswerKind: 'conversation',
        startedAt: 0,
        firstVisibleAt: 100 * round,
        firstVisibleKind: 'first_reply',
        finishedAt,
      },
      bridge: [
        {
          requestId: `r${round}`,
          method: 'stream',
          stage: 'answer',
          tools: [],
          hasSchema: true,
          startedAt: 0,
          endedAt: finishedAt,
          outcome: 'complete',
        },
      ],
      generations: [
        {
          index: round,
          sessionId: 'synthetic-session',
          bridgeRequestId: `r${round}`,
          route: 'plain',
          toolCount: 0,
          hasSchema: true,
          startedAt: 0,
          firstTokenAt: 50,
          endedAt: finishedAt,
          usage: { input: 1000 * round, cached: 100, output: 20, reasoning: 0 },
          nativeTokens: {
            instructions: 600,
            prompt: 200,
            tools: 0,
            schema: 150,
          },
        },
      ],
      loadBefore: load,
      loadAfter: load,
      diagnostics: [],
    });
  const turns = [turn(1, 1000), turn(2, 3000), turn(3, 2000)];
  expect(turns.map(t => t.requests[0]?.generations[0])).toMatchObject(
    [1, 2, 3].map(index => ({ index, sessionId: 'synthetic-session' })),
  );
  const [summary] = summarize(turns, { ordinary: 'Ordinary' });
  expect(summary?.median).toMatchObject({
    modelRequests: 1,
    uncachedInputTokens: 1900,
    firstVisibleMs: 200,
    finalMs: 2000,
  });
  expect(summary?.requests[0]).toMatchObject({
    stage: 'answer',
    instructionsTokens: 600,
    promptTokens: 200,
    schemaTokens: 150,
    firstTokenMs: 50,
  });
  const table = formatAppleTurnReport(
    summarize(turns, { ordinary: 'Ordinary' }),
    {
      host: { Machine: 'synthetic' },
      load: { min: 2, median: 2, max: 2 },
      busiest: [],
      rounds: 3,
    },
  );
  expect(table).toContain('| ordinary | 1 | 1 | 1900 |');
  expect(table).toContain('| 3/3 | answer (conversation) 3/3 |');
  expect(table).toContain('| 1 | answer | stream | 600 | 200 | 0 | 150 |');
});
