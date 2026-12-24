import {
  providerFailure,
  providerSuccess,
  type LanguageModelProvider,
  type LanguageModelRequest,
  type ProviderErrorCode,
} from '@orot/model-runtime';
import { runMultiAgentWorkflow } from '../src';
import { boundedSearchFixture } from './multiAgent-standard-search-fixtures';

/** A bounded native lookup whose answer is slow, fails or never arrives. */
export function run({
  code,
  silentMs = 0,
  stale = false,
  remote = false,
  lookup = true,
  preview = false,
  partial,
  report = false,
}: {
  /** End the answer with this provider failure. */
  code?: ProviderErrorCode;
  /** Send nothing for this long, after `partial` when there is one. */
  silentMs?: number;
  /** The records change while the answer is written. */
  stale?: boolean;
  remote?: boolean;
  /** Mark the answer after the lookup, as Conversation does. */
  lookup?: boolean;
  /** Show streamed text: the task projects it and the caller observes it. */
  preview?: boolean;
  partial?: string;
  report?: boolean;
} = {}) {
  const flow = boundedSearchFixture(true);
  const { provider: base, task, execution } = flow.options;
  const asked: LanguageModelRequest[] = [];
  const control = new AbortController();
  /** Display events in the order the caller saw them. */
  const timeline: string[] = [];
  const onTaskStreamEvent = (event: { type: string; text?: string }) =>
    timeline.push(`${event.type}:${event.text ?? ''}`);
  let current = true;
  const provider: LanguageModelProvider = {
    ...base,
    capabilities: {
      ...base.capabilities,
      processing: remote ? 'remote' : 'on-device',
      streaming: true,
      structuredOutputStreaming: true,
    },
    async *stream(request, options) {
      const answering = request.messages.some((message) => message.role === 'tool');
      if (answering) {
        expect(options?.lookupAnswer).toBe(lookup && !report ? true : undefined);
        asked.push(request);
        if (partial) yield providerSuccess({ type: 'text_delta', text: partial });
        if (silentMs) await new Promise<void>((resolve) => setTimeout(resolve, silentMs));
        if (stale) current = false;
        if (code) {
          yield providerFailure({ code, message: 'private', retryable: false });
          return;
        }
      }
      const result = await base.generate(request, options);
      if (!result.ok) throw new Error('Broken fixture');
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
      ...(lookup && !report ? { lookupAnswer: true } : {}),
      execution: {
        ...execution,
        remoteProcessing: remote,
        // The run deadline is a separate, opt-in control of finite library callers.
        budget: { ...execution.budget, timeoutMs: null },
      },
      revalidateEvidence: async () => current,
      consent: { authorize: async () => 'authorized' as const },
    },
    { signal: control.signal, ...(preview ? { onTaskStreamEvent } : {}) },
  );
  return { result, asked, timeline, control, search: flow.search };
}
