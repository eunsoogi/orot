import {
  providerFailure,
  providerSuccess,
  type LanguageModelExecutionOptions,
  type LanguageModelProvider,
  type LanguageModelRequest,
  type LanguageModelStreamEvent,
  type ProviderResult,
} from '@orot/model-runtime';
import { extractPartialJsonStringAtPath } from '../src/multiAgent/streamProjection';
import type { MultiAgentWorkflowOptions } from '../src';
import { fixture, reference } from './taskCorrectionFixture';

export const LIMIT = 32;
type Event = ProviderResult<LanguageModelStreamEvent>;
export type Reply = readonly Event[];

export const delta = (text: string): Event => providerSuccess({ type: 'text_delta', text });
export const windowFull: Event = providerFailure({
  code: 'context_limit',
  message: 'private',
  retryable: false,
});
const envelope = (value: string, citations?: unknown) =>
  JSON.stringify({ type: 'result', value, ...(citations !== undefined && { citations }) });
/** One finished reply, streamed in two parts. */
export const finished = (value: string, citations: unknown = [reference.evidenceId]): Reply => {
  const text = envelope(value, citations);
  return [
    delta(text.slice(0, 12)),
    delta(text.slice(12)),
    providerSuccess({
      type: 'completed',
      response: { text, toolCalls: [], finishReason: 'complete' },
    }),
  ];
};
export const uncited = (value: string): Reply => {
  const text = envelope(value);
  return [
    delta(text),
    providerSuccess({
      type: 'completed',
      response: { text, toolCalls: [], finishReason: 'complete' },
    }),
  ];
};
/** Some text of the answer and then blanks that never end. */
export const endless = (value: string): Reply => [
  delta(envelope(value).slice(0, -2)),
  ...Array.from({ length: 1000 }, () => delta(' '.repeat(64))),
];

/** The real workflow over a synthetic stream that shows its text while it arrives. */
export function limitedWorkflow(replies: readonly Reply[], limit: number | null = LIMIT) {
  const requests: LanguageModelRequest[] = [];
  const executions: (LanguageModelExecutionOptions | undefined)[] = [];
  const sent: number[] = [];
  const stopped: number[] = [];
  const stream: NonNullable<LanguageModelProvider['stream']> = async function* (request, options) {
    const index = requests.push(request) - 1;
    executions.push(options);
    sent.push(0);
    try {
      for (const event of replies[index] ?? finished('valid')) {
        sent[index]! += 1;
        yield event;
        // A real model never writes two parts at the same instant.
        await new Promise(setImmediate);
      }
    } finally {
      stopped.push(index);
    }
  };
  const base = fixture(async () => windowFull as never);
  const options: MultiAgentWorkflowOptions<string> = {
    ...base,
    ...(limit !== null && { replyOutputLimit: limit }),
    provider: {
      ...base.provider,
      capabilities: { ...base.provider.capabilities, streaming: true },
      stream,
    },
    task: {
      ...base.task,
      projectStreamedText: (raw) => extractPartialJsonStringAtPath(raw, ['value']),
      correctionInstructionForInvalidEnvelope: (reason) =>
        reason.includes('citations') ? 'Return the required citations.' : undefined,
    },
  };
  return { options, requests, executions, sent, stopped };
}
