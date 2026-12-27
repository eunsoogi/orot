import { runMultiAgentWorkflow } from '@orot/agent-runtime';
import type { AppleNativeStreamPacket } from '@orot/provider-apple';
import { EVIDENCE_WORKFLOW_BUDGET } from '../../agent/evidenceWorkflowBudget';
import { deferred } from '../../../test-support/deferred';
import { streamedEvidenceFixture } from '../testSupport/streamedEvidenceFixture';

// The answer after a lookup uses one fresh session, however long the model is
// silent. Its snapshots stay private, and nothing is read or asked again.
test.each([
  { mode: 'grounded', end: 'answer' },
  { mode: 'grounded', end: 'stop' },
  { mode: 'grounded', end: 'deadline' },
  { mode: 'direct', end: 'answer' },
  { mode: 'direct', end: 'stop' },
] as const)(
  'a silent answer of a $mode turn ends by $end',
  async ({ mode, end }) => {
    jest.useFakeTimers({
      doNotFake: ['queueMicrotask', 'nextTick', 'performance'],
    });
    const { run, bridge, native, search, events } =
      streamedEvidenceFixture(mode);
    const original = bridge.stream;
    const late = deferred();
    const fresh: string[] = [];
    const onTaskStreamEvent = jest.fn();
    const control = new AbortController();
    bridge.stream = async function* (
      request,
      id,
      window,
      session,
      cancel,
    ): AsyncGenerator<AppleNativeStreamPacket> {
      if (session === 'fresh') {
        fresh.push(id);
        yield { type: 'snapshot', text: 'private sentinel' };
        await late.promise;
        yield { type: 'snapshot', text: 'late sentinel' };
      }
      yield* original(request, id, window, session, cancel);
    };
    try {
      const result = runMultiAgentWorkflow(
        {
          ...run,
          lookupAnswer: true,
          execution: {
            ...run.execution,
            // Only a finite library caller sets a deadline. The app sets none.
            budget:
              end === 'deadline'
                ? run.execution.budget
                : EVIDENCE_WORKFLOW_BUDGET,
          },
        },
        { signal: control.signal, onTaskStreamEvent },
      );
      const openings = mode === 'grounded' ? 1 : 0;
      await jest.advanceTimersByTimeAsync(0);
      expect(fresh).toHaveLength(1);
      expect(native.cancelled).toHaveLength(openings);
      if (end === 'deadline') {
        expect(run.execution.budget.timeoutMs).toBe(5_000);
        await jest.advanceTimersByTimeAsync(5_000);
        expect(await result).toMatchObject({
          status: 'budget_exceeded',
          reason: 'The run exceeded its time limit.',
        });
      } else {
        await jest.advanceTimersByTimeAsync(600_000);
        expect(native.cancelled).not.toContain(fresh[0]);
        if (end === 'stop') control.abort();
        else late.resolve();
        await jest.advanceTimersByTimeAsync(0);
        expect(await result).toMatchObject(
          end === 'stop'
            ? { status: 'cancelled' }
            : {
                status: 'result',
                checkpoint: { modelCalls: openings + 2, toolCalls: 1 },
              },
        );
      }
      if (end !== 'answer') expect(native.cancelled).toContain(fresh[0]);
      late.resolve();
      await jest.advanceTimersByTimeAsync(600_000);
      expect(fresh).toHaveLength(1);
      expect(search).toHaveBeenCalledTimes(1);
      expect(events.filter(event => event === 'required')).toHaveLength(
        openings,
      );
      expect(
        JSON.stringify([await result, onTaskStreamEvent.mock.calls]),
      ).not.toMatch(/private sentinel|late sentinel/);
    } finally {
      late.resolve();
      jest.useRealTimers();
    }
  },
);
