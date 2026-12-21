import type { LanguageModelProvider } from '@orot/model-runtime';
import type { ModelTextObserver } from '../src/multiAgent/modelCall';
import { guidedStreamObserver } from '../src/multiAgent/streamedEvidenceDecision';

function provider(
  structuredOutputStreaming: boolean | undefined,
  orderedStructuredStream?: true,
): LanguageModelProvider {
  return {
    id: 'synthetic',
    kind: 'remote',
    displayName: 'Synthetic',
    capabilities: {
      inputTypes: ['text'],
      streaming: true,
      structuredOutput: true,
      toolCalling: true,
      structuredOutputStreaming,
      orderedStructuredStream,
    },
    generate: jest.fn(),
    stream: jest.fn(),
  } as unknown as LanguageModelProvider;
}

const display = jest.fn() as unknown as ModelTextObserver;
const decision = Object.assign(jest.fn(), {
  requiresEvidenceFromStream: () => false,
}) as unknown as ModelTextObserver;

beforeEach(() => jest.clearAllMocks());

test('a hidden guided stream stays on the complete path outside the early-stop decision', () => {
  const hidden = provider(false, true);
  expect(guidedStreamObserver(hidden)).toBeUndefined();
  expect(guidedStreamObserver(hidden, display)).toBeUndefined();
  expect(guidedStreamObserver(provider(false), decision)).toBeUndefined();
});

test('the early-stop decision streams privately and never reaches the display', () => {
  const stream = guidedStreamObserver(provider(false, true), decision);
  expect(stream?.observer).toBeDefined();
  expect(stream?.observer).not.toBe(decision);
  expect(stream?.observer?.requiresEvidenceFromStream).toBe(decision.requiresEvidenceFromStream);
  stream!.observer!({ type: 'text_snapshot', text: '{"type":"result"' });
  expect(decision).not.toHaveBeenCalled();
});

test('displayed guided streams keep their existing rules', () => {
  expect(guidedStreamObserver(provider(true), display)).toEqual({
    observer: display,
  });
  expect(guidedStreamObserver(provider(true))).toBeUndefined();
  expect(guidedStreamObserver(provider(undefined))).toEqual({
    observer: undefined,
  });
});

test('a watched lookup answer streams privately only when the route declares limits', () => {
  const watched = Object.assign(jest.fn(), {
    watchLookupAnswer: true as const,
  }) as unknown as ModelTextObserver;
  const limits = { firstProgressMs: 120_000, progressGapMs: 30_000 };
  const hidden = provider(false, true);
  expect(guidedStreamObserver(hidden, watched)).toBeUndefined();
  const declared = {
    ...hidden,
    capabilities: { ...hidden.capabilities, lookupAnswerWatchdog: limits },
  };
  const stream = guidedStreamObserver(declared, watched);
  expect(stream?.observer?.watchLookupAnswer).toBe(true);
  stream!.observer!({ type: 'text_delta', text: 'private' });
  expect(watched).not.toHaveBeenCalled();
});
