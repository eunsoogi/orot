import { runMultiAgentWorkflow } from '@orot/agent-runtime';
import type { AppleNativeStreamPacket } from '@orot/provider-apple';
import { EVIDENCE_WORKFLOW_BUDGET } from '../../agent/evidenceWorkflowBudget';
import { deferred } from '../../../test-support/deferred';
import { streamedEvidenceFixture } from '../testSupport/streamedEvidenceFixture';

// Exercise both interruption points on one turn. A late native packet and
// iterator cleanup must never repeat a read, cancel or publish speculative text.
test.each([
  { mode: 'grounded', budget: 4, stalled: 1, status: 'budget_exceeded' },
  { mode: 'grounded', budget: 4, stalled: 1, status: 'result' },
  { mode: 'grounded', budget: 3, stalled: 1, status: 'unavailable' },
  { mode: 'grounded', budget: 5, stalled: 2, status: 'unavailable' },
  {
    mode: 'grounded',
    budget: 'interactive',
    stalled: 2,
    status: 'unavailable',
  },
  { mode: 'direct', budget: 3, stalled: 1, status: 'result' },
] as const)(
  '$mode, silent requests=$stalled, budget=$budget, outcome=$status',
  async ({ mode, budget, stalled, status }) => {
    jest.useFakeTimers({
      doNotFake: ['queueMicrotask', 'nextTick', 'performance'],
    });
    const { run, bridge, requests, native, search, events } =
      streamedEvidenceFixture(mode);
    const deadline =
      status === 'budget_exceeded' ? run.execution.budget.timeoutMs : null;
    const original = bridge.stream;
    const late = deferred();
    const watches: string[] = [];
    const onTaskStreamEvent = jest.fn();
    bridge.stream = async function* (
      request,
      id,
      window,
      session,
      cancel,
    ): AsyncGenerator<AppleNativeStreamPacket> {
      if (session === 'fresh') {
        watches.push(id);
        if (watches.length <= stalled) {
          requests.push(request);
          try {
            yield { type: 'snapshot', text: 'private sentinel' };
            await late.promise;
            yield { type: 'snapshot', text: 'late sentinel' };
          } finally {
            cancel?.();
          }
          return;
        }
      }
      yield* original(request, id, window, session, cancel);
    };
    try {
      const result = runMultiAgentWorkflow(
        {
          ...run,
          watchLookupAnswer: true,
          execution: {
            ...run.execution,
            // Test the real app budget and separate finite controls.
            budget:
              budget === 'interactive'
                ? EVIDENCE_WORKFLOW_BUDGET
                : {
                    ...run.execution.budget,
                    timeoutMs: deadline,
                    maxModelCalls: budget,
                  },
          },
        },
        { onTaskStreamEvent },
      );
      const beforeRead = mode === 'grounded' ? 1 : 0;
      await jest.advanceTimersByTimeAsync(0);
      expect(search).toHaveBeenCalledTimes(1);
      expect(watches).toHaveLength(1);
      expect(native.cancelled).toHaveLength(beforeRead);
      // Keep the source fixture's shorter deadline as the independent control.
      if (deadline !== null) {
        expect(deadline).toBe(5_000);
        await jest.advanceTimersByTimeAsync(deadline);
        expect(await result).toMatchObject({
          status: 'budget_exceeded',
          reason: 'The run exceeded its time limit.',
        });
        late.resolve();
        await jest.advanceTimersByTimeAsync(20_000);
        expect(watches).toHaveLength(1);
        expect(search).toHaveBeenCalledTimes(1);
        expect(native.cancelled).toHaveLength(3);
        expect(new Set(native.cancelled).size).toBe(3);
        return;
      }
      await jest.advanceTimersByTimeAsync(19_999);
      expect(native.cancelled).toHaveLength(beforeRead);
      await jest.advanceTimersByTimeAsync(1);
      if (stalled === 2) await jest.advanceTimersByTimeAsync(20_000);
      const outcome = await result;
      expect(outcome.status).toBe(status);
      expect(outcome.checkpoint).toMatchObject({
        toolCalls: 1,
        modelCalls:
          budget === 'interactive'
            ? beforeRead + 3
            : Math.min(budget, beforeRead + 3),
      });
      if (status === 'unavailable')
        expect(outcome).toMatchObject({
          providerErrorCode: 'response_stalled',
        });
      expect(watches).toHaveLength(budget === beforeRead + 2 ? 1 : 2);
      expect(new Set(watches).size).toBe(watches.length);
      if (watches.length === 2) {
        expect(requests.at(-1)?.tools).toBeUndefined();
        expect(requests.at(-1)?.toolChoice).toBeUndefined();
        expect(requests.at(-1)?.messages.some(m => m.role === 'tool')).toBe(
          false,
        );
      }
      late.resolve();
      await jest.advanceTimersByTimeAsync(0);
      expect(events.filter(e => e === 'required')).toHaveLength(beforeRead);
      expect(search).toHaveBeenCalledTimes(1);
      // Ending an unfinished handoff also releases its retained tool callback.
      expect(native.cancelled).toEqual(
        expect.arrayContaining(watches.slice(0, stalled)),
      );
      expect(native.cancelled).toHaveLength(beforeRead + stalled + 1);
      expect(new Set(native.cancelled).size).toBe(native.cancelled.length);
      expect(
        JSON.stringify([outcome, onTaskStreamEvent.mock.calls]),
      ).not.toMatch(/private sentinel|late sentinel/);
    } finally {
      late.resolve();
      jest.useRealTimers();
    }
  },
);
