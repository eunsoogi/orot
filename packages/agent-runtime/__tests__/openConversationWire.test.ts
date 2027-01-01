import type {
  ContextTokenPiece,
  LanguageModelProvider,
  LanguageModelRequest,
} from '@orot/model-runtime';
import { planConversationWire } from '../src/multiAgent/conversationWireSizing';
import type { ConversationHistorySizingOwner } from '../src/multiAgent/conversationHistorySizing';
import type { RuntimeContext } from '../src/multiAgent/runtimeContext';
import { fixture } from './conversationRequestSizingFixture';

const WINDOW = 8192;
/** Tokens that a conversation leaves for one reply on top of the framing reserve. */
const REPLY = 1024;

/** One turn in a conversation whose context the provider still holds. A character of
 * the prompt is one token; the fixed parts cost `fixed` once they were counted. */
async function openConversation(input: {
  fixed: number;
  content: string;
  read?: boolean;
  owner: Partial<ConversationHistorySizingOwner>;
}) {
  const source = fixture(input.read === true, true).original;
  const request: LanguageModelRequest = {
    ...source,
    messages: [...source.messages, { role: 'user', content: input.content }],
  };
  const prompt = (wire: LanguageModelRequest) =>
    wire.messages.map((message) => ('content' in message ? message.content : '')).join('');
  const tokens = (piece: ContextTokenPiece) => {
    if ('text' in piece) return piece.text.length;
    return JSON.stringify(piece.value) === '[]' ? 0 : 1200;
  };
  const countPieces = jest.fn(async (pieces: readonly ContextTokenPiece[]) =>
    pieces.map((piece) => (piece.kind === 'instructions' ? input.fixed : tokens(piece))),
  );
  let continues = false;
  const provider = {
    capabilities: { contextWindowTokens: WINDOW },
    continuesConversation: () => continues,
    contextTokenCounter: {
      requestPieces: (wire: LanguageModelRequest): ContextTokenPiece[] => [
        { kind: 'prompt', text: prompt(wire) },
        { kind: 'instructions', text: 'policy' },
        { kind: 'tools', value: wire.tools ? ['declared'] : [] },
      ],
      countPieces,
    },
  } as unknown as LanguageModelProvider;
  const plan = (wire: LanguageModelRequest) =>
    planConversationWire(
      {
        options: {
          provider,
          conversationReply: true,
          conversationHistorySizing: input.owner,
          task: { requiredToolEvidenceKinds: [] },
          tools: [],
          execution: {},
        },
        completedConversationRead: input.read === true,
        signal: new AbortController().signal,
      } as unknown as RuntimeContext<unknown>,
      wire,
    );
  // The turn that opened the conversation counted the fixed parts.
  await plan(source);
  continues = true;
  countPieces.mockClear();
  const planned = (await plan(request)).request;
  const size = (
    await countPieces([
      { kind: 'prompt', text: prompt(planned) },
      { kind: 'instructions', text: 'policy' },
      { kind: 'tools', value: planned.tools ? ['declared'] : [] },
    ])
  ).reduce((total, count) => total + count, 0);
  return { planned, request, left: WINDOW - size, counted: countPieces.mock.calls.length - 1 };
}

const within = (value: boolean | undefined) => async () => value;

test('an answer after a large lookup keeps the room for its reply in an open conversation', async () => {
  const { planned, left } = await openConversation({
    fixed: 5100,
    content: 'e'.repeat(1200),
    read: true,
    owner: { withinTurnRoom: within(true), compactible: () => false },
  });
  // With the tools only a short reply would fit before the window is full.
  expect(planned.tools).toBeUndefined();
  expect(left).toBeGreaterThanOrEqual(REPLY);
});

test('a large question is measured although earlier turns are in their share', async () => {
  const minimum = jest.fn(async () => undefined);
  const { counted } = await openConversation({
    fixed: 5100,
    content: 'q'.repeat(1200),
    owner: { withinTurnRoom: within(true), compactible: () => true, minimum },
  });
  expect(counted).toBe(1);
});

test.each([
  ['a short question that leaves the room anyway', 200, true],
  ['a question that no step could make smaller', 1200, false],
])('%s continues the open conversation without a count', async (_, length, compactible) => {
  const { planned, request, counted } = await openConversation({
    fixed: 5100,
    content: 'q'.repeat(length),
    owner: { withinTurnRoom: within(true), compactible: () => compactible },
  });
  expect(planned).toBe(request);
  expect(counted).toBe(0);
});
