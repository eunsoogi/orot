import type {
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import type { AppleFoundationModelsNativeBridge } from '@orot/provider-apple';
import { keepAppleConversation } from '../keptConversationBridge';
import type { AppleNativeRequest } from '../schema';

export interface Exchange {
  readonly question: string;
  readonly answer: string;
}
type Change = Partial<LanguageModelRequest> & {
  readonly instructions?: string;
  readonly summary?: string;
};

const tool = {
  name: 'read_records',
  description: 'Read records',
  inputSchema: {
    type: 'object',
    properties: { query: { type: 'string' } },
    required: ['query'],
    additionalProperties: false,
  },
};

/** One complete Conversation request as the shared writer lays it out: the
 * instructions, one block per saved exchange, app notes, then the question. */
export function conversationRequest(
  saved: readonly Exchange[],
  question: string,
  {
    instructions = 'Answer the synthetic question.',
    summary,
    ...change
  }: Change = {},
): LanguageModelRequest {
  const blocks = saved.length
    ? [
        {
          historyLayout: 'one JSON object per exchange',
          ...(summary ? { priorDialogueSummary: summary } : {}),
        },
        ...saved.map((exchange, referenceIndex) => ({
          previousConversation: {
            messages: [
              { role: 'user', content: exchange.question },
              { role: 'assistant', content: 'See priorDialogue.' },
            ],
          },
          priorDialogue: { entries: [{ referenceIndex, ...exchange }] },
        })),
      ]
    : [];
  return {
    messages: [
      { role: 'system', content: instructions },
      ...blocks.map(block => ({
        role: 'user' as const,
        content: JSON.stringify(block),
      })),
      { role: 'user', content: 'Planning capacity: synthetic.' },
      {
        role: 'user',
        content: JSON.stringify({ rules: 'Be brief.', question }),
      },
    ],
    tools: [tool],
    conversationPrefix: {
      hasHistory: blocks.length > 0,
      historyBlocks: Math.max(blocks.length, 1),
    },
    responseFormat: {
      name: 'Answer',
      schema: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['result'] },
          value: {
            type: 'object',
            properties: {
              answerKind: {
                type: 'string',
                enum: ['conversation', 'grounded', 'prior_output'],
              },
              answer: { type: 'string', description: 'The reply.' },
              authoredMemorySpan: { type: 'string' },
            },
            required: ['answerKind', 'answer'],
            additionalProperties: false,
          },
          citations: { type: 'array', items: { type: 'string' } },
        },
        required: ['type', 'value', 'citations'],
        additionalProperties: false,
      },
    },
    ...change,
  };
}

/** A complete reply in the envelope that the Conversation task asks for. */
export const reply = (
  answer: string,
  fields: { readonly authoredMemorySpan?: string } = {},
): LanguageModelResponse => ({
  text: '',
  structuredOutput: {
    type: 'result',
    value: { answerKind: 'conversation', answer, ...fields },
    citations: [],
  },
  toolCalls: [],
  finishReason: 'complete',
});

/** The adapter's kept-session policy over a scripted native module. */
export function keptConversation() {
  const wires: AppleNativeRequest[] = [];
  const release = jest.fn();
  const plain = jest.fn(async () => reply('separate session'));
  const next: (() => Promise<LanguageModelResponse>)[] = [];
  let ids = 0;
  let conversation = 'conversation-1';
  const generate = async (wire: AppleNativeRequest) => {
    wires.push(wire);
    return next.shift()!();
  };
  let snapshots: readonly string[] = [];
  async function* stream(wire: AppleNativeRequest) {
    for (const text of snapshots) yield { type: 'snapshot' as const, text };
    try {
      yield { type: 'completed' as const, response: await generate(wire) };
    } catch (error) {
      const { code, message } = error as { code: string; message: string };
      yield { type: 'error' as const, code, message };
    }
  }
  const bridge = keepAppleConversation(
    {
      getAvailability: async () => ({
        status: 'available',
        keepsConversationSession: true,
      }),
      generate: plain,
      cancel: jest.fn(),
    } as unknown as AppleFoundationModelsNativeBridge,
    { generate, stream, release },
    () => `session-${++ids}`,
  );
  const script = (outcomes: readonly (LanguageModelResponse | Error)[]) => {
    for (const outcome of outcomes)
      next.push(async () => {
        if (outcome instanceof Error) throw outcome;
        return outcome;
      });
  };
  return {
    bridge,
    wires,
    release,
    plain,
    /** Start with availability, as the app does before any request. */
    open: () => bridge.getAvailability(),
    send(
      request: LanguageModelRequest,
      ...outcomes: (LanguageModelResponse | Error)[]
    ) {
      script(outcomes);
      return bridge.generate(request, 'request', undefined, undefined, {
        id: conversation,
      });
    },
    /** The app sends a request once more after its reply was cut. */
    repeat(
      request: LanguageModelRequest,
      ...outcomes: (LanguageModelResponse | Error)[]
    ) {
      script(outcomes);
      return bridge.generate(request, 'repeat', undefined, 'repeat', {
        id: conversation,
      });
    },
    /** Open another conversation for the following requests. */
    select(id: string) {
      conversation = id;
    },
    /** What the app receives while these native snapshots arrive. */
    async stream(
      request: LanguageModelRequest,
      texts: readonly string[],
      ...outcomes: (LanguageModelResponse | Error)[]
    ) {
      snapshots = texts;
      script(outcomes);
      const received = [];
      const invocation = { id: conversation };
      for await (const packet of bridge.stream(
        request,
        'request',
        undefined,
        undefined,
        undefined,
        invocation,
      ))
        received.push(packet);
      return received;
    },
    /** The next native reply, for a request made through `bridge`. */
    script: (outcome: LanguageModelResponse | Error) => script([outcome]),
    sessions: () => wires.map(wire => wire.kept?.session ?? wire.keptAside),
    /** Every word the native session was given for one request. */
    read: (index: number) => JSON.stringify(wires[index]),
  };
}

export const first = { question: 'first question', answer: 'first answer' };
export const second = { question: 'second question', answer: 'second answer' };

export async function afterFirstTurn() {
  const kept = keptConversation();
  await kept.open();
  await kept.send(conversationRequest([], first.question), reply(first.answer));
  return kept;
}

export const failure = (code: string) =>
  Object.assign(new Error(code), { code });
