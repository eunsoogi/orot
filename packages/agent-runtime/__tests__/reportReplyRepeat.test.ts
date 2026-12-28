import {
  carryTerminalGenerationLimit,
  providerFailure,
  type LanguageModelStreamEvent,
  type ProviderResult,
} from '@orot/model-runtime';
import {
  runMultiAgentWorkflow,
  type MultiAgentProgressEvent,
  type MultiAgentResponderStreamEvent,
} from '../src';
import { callModelWithEvidenceFreshness } from '../src/multiAgent/modelCallFreshness';
import type { RuntimeContext } from '../src/multiAgent/runtimeContext';
import {
  delta,
  finished,
  limitedWorkflow,
  uncited,
  windowFull,
  type Reply,
} from './replyOutputLimitFixture';
import { operationJournalFixture } from './workflow-operation-journal-fixture';

/** Both ways in which a run is known to write a report. */
const kinds = [
  ['a report task', { nativeEvidenceProgress: 'until_unchanged' }, {}],
  ['a report of a task that also answers', {}, { reportReply: true }],
] as const;

function reportWorkflow(replies: readonly Reply[], [, task, extra]: (typeof kinds)[number]) {
  const workflow = limitedWorkflow(replies, null);
  const options = {
    ...workflow.options,
    ...extra,
    task: { ...workflow.options.task, ...task },
  } as typeof workflow.options;
  return { ...workflow, options };
}

const ended = (
  code: 'output_length_limit' | 'provider_unavailable' | 'context_limit',
  limit?: 'generation_length' | 'context_window',
): ProviderResult<LanguageModelStreamEvent> =>
  providerFailure(
    carryTerminalGenerationLimit({ code, message: 'private', retryable: false }, limit),
  );
const part = delta('{"type":"result","value":"fir');
const cut: Reply = [part, ended('output_length_limit')];
const good = finished('valid');

async function run(replies: readonly Reply[], kind: (typeof kinds)[number]) {
  const workflow = reportWorkflow(replies, kind);
  const events: MultiAgentResponderStreamEvent[] = [];
  const progress: MultiAgentProgressEvent[] = [];
  const result = await runMultiAgentWorkflow(workflow.options, {
    onTaskStreamEvent: (event) => events.push(event),
    onProgress: (event) => progress.push(event),
  });
  return { ...workflow, result, events, progress };
}

describe.each(kinds)('%s', (...kind) => {
  test.each<[string, Reply]>([
    ['the output limit', cut],
    [
      'an output limit that only the mark names',
      [ended('provider_unavailable', 'generation_length')],
    ],
  ])('is asked for once more after %s', async (_, first) => {
    const { result, requests, executions } = await run([first, good], kind);
    expect(result).toMatchObject({ status: 'result', value: 'valid' });
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual(requests[0]);
    // The repeat is marked for the adapter, and the app sets no limit of its own.
    expect(executions.map((options) => options?.repeated)).toEqual([undefined, true]);
    expect(executions[1]).not.toHaveProperty('replyOutputLimit');
  });

  test('is never asked for a third time', async () => {
    const twice = await run([cut, cut, good], kind);
    expect(twice.result).toMatchObject({ providerErrorCode: 'output_length_limit' });
    expect(twice.requests).toHaveLength(2);
    // Not to correct the second reply either.
    const invalid = await run([cut, uncited('valid'), good], kind);
    expect(invalid.result.status).toBe('invalid_output');
    expect(invalid.requests).toHaveLength(2);
  });

  test('asks once more for a cut correction and sends three requests at most', async () => {
    const { result, requests, executions } = await run([uncited('valid'), cut, good], kind);
    expect(result).toMatchObject({ status: 'result', value: 'valid' });
    // The first request, its correction and the same correction again.
    expect(requests).toHaveLength(3);
    expect(requests[1]).not.toEqual(requests[0]);
    expect(requests[2]).toEqual(requests[1]);
    expect(executions.map((options) => options?.repeated)).toEqual([undefined, undefined, true]);
    for (const last of [cut, uncited('valid')]) {
      const more = await run([uncited('valid'), cut, last, good], kind);
      expect(more.result.status).not.toBe('result');
      expect(more.requests).toHaveLength(3);
    }
  });

  test.each<[string, Reply]>([
    ['a window that filled after some text', [part, windowFull]],
    ['a window that the provider names as the end', [ended('context_limit', 'context_window')]],
  ])('does not repeat a context refusal after %s', async (_, first) => {
    const { result, requests } = await run([first, good], kind);
    expect(result).toMatchObject({ status: 'unavailable', providerErrorCode: 'context_limit' });
    expect(requests).toHaveLength(1);
  });

  test.each<[string, Reply]>([
    ['a window that was full before any text', [windowFull]],
    ['a provider that did not answer', [part, ended('provider_unavailable')]],
  ])('is not asked for again after %s', async (_, first) => {
    const { result, requests } = await run([first, good], kind);
    expect(result.status).not.toBe('result');
    expect(requests).toHaveLength(1);
  });

  test('keeps the shown step and text during the second request', async () => {
    const once = await run([good], kind);
    const { progress, events } = await run([cut, good], kind);
    // The progress is the same as without the cut reply.
    const steps = (all: MultiAgentProgressEvent[]) =>
      all.map((event) => [event.type, 'phase' in event ? event.phase : undefined]);
    expect(steps(progress)).toEqual(steps(once.progress));
    const starts = events.filter((event) => event.type === 'started');
    expect(starts.slice(1).every((event) => event.keepsDraft)).toBe(true);
  });

  test('opened again after its cut reply sends only the second request', async () => {
    const { options, requests } = reportWorkflow([cut, good], kind);
    const { journal, records } = operationJournalFixture();
    const open = () =>
      ({
        options: { ...options, operationJournal: journal },
        signal: new AbortController().signal,
        currentEvidence: { items: [], coverage: [], conflicts: [] },
        activeModelOperation: { operationKey: 'model', callIndex: 0 },
      }) as unknown as RuntimeContext<unknown>;
    const send = (context = open()) =>
      callModelWithEvidenceFreshness(context, {
        messages: [{ role: 'user', content: 'Synthetic input.' }],
      });
    const closed = open();
    // The app ended before the second request was sent.
    closed.extraReplyRequestUsed = true;
    await send(closed);
    expect(requests).toHaveLength(1);
    // The saved cause holds none of the text that arrived.
    expect(JSON.stringify(records.get('model:call-1')!.state)).not.toContain('fir');
    expect(await send()).toMatchObject({ status: 'response' });
    expect(requests).toHaveLength(2);
  });
});
