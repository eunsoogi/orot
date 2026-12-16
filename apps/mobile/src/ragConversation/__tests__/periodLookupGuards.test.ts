import { runMultiAgentWorkflow } from '@orot/agent-runtime';
import type { LanguageModelRequest } from '@orot/model-runtime';
import { standardSearchFixture } from '../../../../../packages/agent-runtime/__tests__/multiAgent-standard-search-fixtures';
import { operationJournalFixture } from '../../../../../packages/agent-runtime/__tests__/workflow-operation-journal-fixture';
import { journalVerifiedConversationDecisions } from '../journalVerifiedConversationDecisions';
import {
  periodLookupWorkflow,
  proposal,
  question,
  rejected,
  relative,
} from '../testSupport/periodLookupWorkflow';
import { routes } from '../testSupport/periodLookupTransport';

describe.each(routes.filter(route => route !== 'Apple Intelligence'))(
  '%s correction consent',
  route => {
    test.each(['revoked', 'recipient changed', 'Stop'])(
      'no second send when %s',
      async change => {
        const controller = new AbortController();
        const { run, readGrant, resolveOwner, owner, grant, search, wires } =
          periodLookupWorkflow(route);
        readGrant
          .mockResolvedValueOnce(grant)
          .mockImplementationOnce(async () => {
            if (change === 'revoked') return null;
            if (change === 'Stop') controller.abort();
            if (change === 'recipient changed') {
              resolveOwner.mockResolvedValue({
                ...owner,
                identity: { ...owner.identity, recipient: 'Another recipient' },
              });
            }
            return grant;
          });
        const result = await runMultiAgentWorkflow(run, {
          signal: controller.signal,
        });
        expect(result.status).toBe(
          change === 'Stop' ? 'cancelled' : 'consent_required',
        );
        expect(wires()).toHaveLength(1);
        expect(readGrant).toHaveBeenCalledTimes(2);
        const correction = resolveOwner.mock.calls[2]?.[0];
        expect(correction?.payload.messages).toEqual([
          {
            role: 'system',
            content:
              'Invalid lookup arguments. Correct the single call using its schema. Preserve the requested period, record types and source.',
          },
          { role: 'user', content: question },
        ]);
        expect(correction?.recipient).toBe(owner.identity.recipient);
        expect(search).not.toHaveBeenCalled();
      },
    );
  },
);

test.each([
  [
    'period',
    proposal({
      ...relative,
      period: { mode: 'duration', recent: { count: 3, unit: 'weeks' } },
    }),
  ],
  ['missing period', proposal({ topics: relative.topics })],
  ['record type', proposal({ ...relative, topics: ['activity'] })],
  ['source', { ...proposal(relative), name: 'external_read' }],
  ['invalid repair', proposal(rejected.arguments)],
] as const)(
  'a different %s cannot reach the reader or retry',
  async (_, replacement) => {
    const { run, wires, search } = periodLookupWorkflow('ChatGPT', [
      rejected,
      replacement,
    ]);
    const result = await runMultiAgentWorkflow(run);
    expect(result.status).toBe('invalid_output');
    expect(wires()).toHaveLength(2);
    expect(search).not.toHaveBeenCalled();
  },
);

test.each(['conflict', 'denied', 'unavailable', 'limit'])(
  'no repair is sent for %s',
  async condition => {
    const bad =
      condition === 'conflict'
        ? proposal({ ...rejected.arguments, days: 14 })
        : condition === 'unavailable'
          ? { ...rejected, name: 'missing-tool' }
          : rejected;
    const { run, search, wires } = periodLookupWorkflow('ChatGPT', [bad]);
    const result = await runMultiAgentWorkflow({
      ...run,
      execution: {
        ...run.execution,
        ...(condition === 'denied' && {
          allowedScope: { sourceKinds: ['external_medical'] },
        }),
        ...(condition === 'limit' && {
          budget: { ...run.execution.budget, maxModelCalls: 2 },
        }),
      },
    });
    // A disallowed source invalidates the offer before the first request.
    expect(result.status).toBe('invalid_output');
    expect(wires()).toHaveLength(condition === 'denied' ? 0 : 1);
    expect(search).not.toHaveBeenCalled();
  },
);

test('a durable repair does not bind or acknowledge a queued instruction', async () => {
  const { run, wires, search } = periodLookupWorkflow('Gemini');
  const { saver, config } = standardSearchFixture(true);
  const { journal, records } = operationJournalFixture();
  const steering = {
    bind: jest.fn(
      async (_id: string, request: LanguageModelRequest) => request,
    ),
    acknowledge: jest.fn(async (_id: string) => true),
    list: async () => [],
    enqueue: async () => false,
  };
  const options = {
    ...run,
    checkpointer: saver,
    operationJournal: { ...journal, steering },
    journalVerifiedModelDecisions: journalVerifiedConversationDecisions(run),
  };
  const result = await runMultiAgentWorkflow(options, { config });
  expect(result.status).toBe('result');
  expect(wires()).toHaveLength(3);
  expect(search).toHaveBeenCalledTimes(1);
  const repairs = [...records].filter(([, row]) =>
    row.input.includes('Invalid lookup arguments.'),
  );
  expect(repairs).toHaveLength(1);
  expect(repairs[0]?.[1].input).not.toMatch(
    /private-invalid|private-id|private-history/u,
  );
  expect(steering.bind).toHaveBeenCalledTimes(2);
  expect(steering.acknowledge).toHaveBeenCalledTimes(2);
  expect(steering.bind.mock.calls.map(([id]) => id)).not.toContain(
    repairs[0]?.[0],
  );
  expect(steering.acknowledge).not.toHaveBeenCalledWith(repairs[0]?.[0]);
});
