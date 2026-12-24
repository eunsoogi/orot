import {
  providerFailure,
  providerSuccess,
  type LanguageModelProvider,
  type LanguageModelRequest,
  type ProviderErrorCode,
} from '@orot/model-runtime';
import { runMultiAgentWorkflow } from '../src';
import { boundedSearchFixture } from './multiAgent-standard-search-fixtures';

/** A bounded native lookup whose watched answers fail, stall or never answer. */
export function run({
  codes = ['response_stalled'],
  stopAt = 0,
  stale = false,
  remote = false,
  watch = true,
  canWatch = true,
  limit = 4,
  illegalCall = false,
  silent = false,
  consentAt,
  recipientChangeAt,
  preview = false,
  partial,
  report = false,
}: {
  codes?: ProviderErrorCode[];
  stopAt?: number;
  stale?: boolean;
  remote?: boolean;
  watch?: boolean;
  canWatch?: boolean;
  limit?: number;
  illegalCall?: boolean;
  /** Watched requests that never answer, instead of a provider-reported stall. */
  silent?: boolean;
  /** Deny remote consent from this model call on. */
  consentAt?: number;
  /** Select another recipient before this model call. */
  recipientChangeAt?: number;
  /** Show streamed text: the task projects it and the caller observes it. */
  preview?: boolean;
  /** Text a silent watched reply sends before it goes quiet. */
  partial?: string;
  /** A report task: its replies are watched by the call signal, without display rules. */
  report?: boolean;
} = {}) {
  const flow = boundedSearchFixture(true);
  const { provider: base, task, execution } = flow.options;
  const watched: LanguageModelRequest[] = [];
  const control = new AbortController();
  /** Display events and progress phases in the order the caller saw them. */
  const timeline: string[] = [];
  const onProgress = jest.fn((event: { type: string; phase?: string }) => {
    if (event.type === 'model_started') timeline.push(`progress:${event.phase}`);
  });
  const onTaskStreamEvent = (event: { type: string; text?: string }) =>
    timeline.push(`${event.type}:${event.text ?? ''}`);
  const signals: AbortSignal[] = [];
  /** Text of each watched answer that completed. */
  const answers: string[] = [];
  let current = true;
  let calls = 0;
  let selected = 'selected-account';
  const provider: LanguageModelProvider = {
    ...base,
    capabilities: {
      ...base.capabilities,
      processing: remote ? 'remote' : 'on-device',
      streaming: true,
      structuredOutputStreaming: true,
      ...(canWatch
        ? { lookupAnswerWatchdog: { firstProgressMs: 120_000, progressGapMs: 30_000 } }
        : {}),
    },
    async *stream(request, options) {
      const answering = report
        ? request.messages.some((m) => m.role === 'tool') || watched.length > 0
        : options?.watchLookupAnswer;
      if (answering) {
        watched.push(request);
        if (watched.length === stopAt) control.abort();
        if (silent && watched.length <= codes.length) {
          signals.push(options!.callSignal!);
          if (partial) yield providerSuccess({ type: 'text_delta', text: partial });
          // Never settles: only the shared limit and the call signal end it.
          await new Promise<void>(() => {});
        }
        const code = codes[watched.length - 1];
        if (code) {
          if (stale) current = false;
          yield providerFailure({ code, message: 'private', retryable: false });
          return;
        }
        if (illegalCall) {
          const toolCall = {
            name: 'search_records',
            id: 'forbidden',
            arguments: { query: 'again' },
          };
          yield providerSuccess({ type: 'tool_call', toolCall });
          yield providerSuccess({
            type: 'completed',
            response: { text: '', toolCalls: [toolCall], finishReason: 'tool_calls' },
          });
          return;
        }
      }
      const result = await base.generate(request, options);
      if (!result.ok) throw new Error('Broken fixture');
      if (answering) answers.push(result.value.text);
      for (const toolCall of result.value.toolCalls)
        yield providerSuccess({ type: 'tool_call', toolCall });
      yield providerSuccess({ type: 'completed', response: result.value });
    },
  };
  const result = runMultiAgentWorkflow(
    {
      ...flow.options,
      provider,
      task: {
        ...task,
        nativeToolResultMode: 'evidence_references',
        ...(report ? { nativeEvidenceProgress: 'until_unchanged' as const } : {}),
        ...(preview ? { projectStreamedText: (raw: string) => raw } : {}),
      },
      ...(watch && !report ? { watchLookupAnswer: true } : {}),
      execution: {
        ...execution,
        remoteProcessing: remote,
        budget: {
          ...execution.budget,
          maxModelCalls: limit,
          // The run deadline is a separate control; isolate the reply limits.
          ...(silent ? { timeoutMs: null } : {}),
        },
      },
      revalidateEvidence: async () => current,
      consent: {
        authorize: jest.fn(async (outbound: { recipient: string }) => {
          calls += 1;
          if (calls === recipientChangeAt) selected = 'another-account';
          if (consentAt !== undefined && calls >= consentAt) return 'denied' as const;
          return outbound.recipient === selected ? ('authorized' as const) : ('denied' as const);
        }),
      },
    },
    { signal: control.signal, onProgress, ...(preview ? { onTaskStreamEvent } : {}) },
  );
  return {
    result,
    watched,
    answers,
    onProgress,
    timeline,
    signals,
    control,
    search: flow.search,
  };
}
