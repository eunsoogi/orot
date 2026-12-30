import type {
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import type {
  AppleConversationInvocation,
  AppleFoundationModelsNativeBridge,
  AppleNativeResponse,
  AppleNativeStreamPacket,
} from '@orot/provider-apple';
import { createKeptConversation, type KeptAttempt } from './keptConversation';
import type { KeptRetry } from './keptRequest';
import { keptAside } from './keptAside';
import {
  hasKeptResult,
  isAnswerText,
  readLookup,
  repeatsLookup,
} from './keptLookup';
import type { AppleNativeRequest } from './schema';

interface KeptTransport {
  generate(
    wire: AppleNativeRequest,
    requestId: string,
  ): Promise<AppleNativeResponse>;
  stream(
    wire: AppleNativeRequest,
    requestId: string,
    cancelGeneration?: () => void,
  ): AsyncIterable<AppleNativeStreamPacket>;
  release(): void;
}

/** Codes that prove no generation used this request in the kept session. */
const notStarted = ['KEPT_SESSION_UNAVAILABLE', 'CONTEXT_LIMIT_EXCEEDED'];

let sessions = 0;
/** Sends requests of one live conversation through the kept native session.
 * Requests without a conversation, and systems without support, are unchanged. */
export function keepAppleConversation(
  bridge: AppleFoundationModelsNativeBridge,
  native: KeptTransport,
  newSession = () => `kept-${Date.now()}-${++sessions}`,
): AppleFoundationModelsNativeBridge {
  const kept = createKeptConversation(newSession);
  let supported = false;

  async function aside(
    request: LanguageModelRequest,
    requestId: string,
    { id, expectedReplies, aside: beside }: AppleConversationInvocation,
  ) {
    const small = keptAside(request, expectedReplies);
    const wire = small && kept.aside(id, small, !beside);
    if (!wire) return;
    try {
      const response = await native.generate(wire, requestId);
      const reply = small.read(response.structuredOutput, requestId);
      if (!reply)
        throw Object.assign(new Error('Invalid separate reply.'), {
          code: 'GENERATION_FAILED',
        });
      if (!beside) kept.lookedUp(wire.keptAside!);
      return reply;
    } catch (error) {
      if (notStarted.includes(codeOf(error))) return;
      throw error;
    }
  }

  function answer(
    request: LanguageModelRequest,
    conversation: AppleConversationInvocation,
    window?: number,
    again?: KeptRetry,
    repeated = false,
  ): KeptAttempt | undefined {
    const attempt =
      window === undefined
        ? kept.answer(request, conversation, again, repeated && !again)
        : undefined;
    if (!attempt) release();
    return attempt;
  }

  /** Ask the same question once more in a new, smaller session. Large evidence can
   * overflow one that also holds the instructions of small tasks, and a stopped
   * answer can leave the session busy. */
  const needsNewSession = (
    { canShrink }: KeptAttempt,
    code: string,
    shown = false,
  ) =>
    code === 'KEPT_SESSION_UNAVAILABLE' ||
    (canShrink && !shown && code === 'CONTEXT_LIMIT_EXCEEDED');

  function release() {
    kept.drop();
    native.release();
  }

  /** Returns why the caller should ask once more, which a `last` attempt never
   * asks for. */
  async function* streamed(
    request: LanguageModelRequest,
    attempt: KeptAttempt,
    requestId: string,
    cancel?: () => void,
    last = false,
  ): AsyncGenerator<AppleNativeStreamPacket, KeptRetry | undefined> {
    let outcome: LanguageModelResponse | 'stopped' | 'cut' | undefined =
      'stopped';
    let shown = false;
    try {
      for await (const packet of native.stream(
        attempt.wire,
        requestId,
        cancel,
      )) {
        if (packet.type === 'completed') {
          outcome = undefined;
          if (wasCut(request, packet.response)) {
            outcome = 'cut';
            yield packet;
            continue;
          }
          outcome = readLookup(packet.response, requestId);
          attempt.settle(outcome);
          if (!last && repeatsLookup(request, outcome)) return 'other';
          yield { type: 'completed', response: outcome };
        } else if (packet.type === 'snapshot') {
          // A lookup is not answer text, and neither is an undecided reply.
          if (!isAnswerText(packet.text)) continue;
          shown = true;
          yield packet;
        } else {
          if (packet.type === 'error') outcome = undefined;
          if (
            packet.type === 'error' &&
            !last &&
            needsNewSession(attempt, packet.code, shown)
          )
            return 'smaller';
          yield packet;
        }
      }
    } finally {
      attempt.settle(outcome);
    }
  }

  return {
    cancel: requestId => bridge.cancel(requestId),
    retireToolCallback: async (requestId, callId) =>
      bridge.retireToolCallback?.(requestId, callId),
    async getAvailability() {
      const value = await bridge.getAvailability();
      supported = value.keepsConversationSession === true;
      return value;
    },
    async generate(request, requestId, window, session, conversation) {
      const linked = hasKeptResult(request) ? 'repeat' : session;
      const plain = () => bridge.generate(request, requestId, window, linked);
      if (!supported || !conversation) return plain();
      if (isSmall(request, conversation))
        return (
          (await aside(request, requestId, conversation)) ?? (await plain())
        );
      let again: KeptRetry | undefined;
      for (const last of [false, true]) {
        const attempt = answer(
          request,
          conversation,
          window,
          again,
          session === 'repeat',
        );
        if (!attempt) break;
        try {
          const reply = await native.generate(attempt.wire, requestId);
          if (wasCut(request, reply)) {
            attempt.settle('cut');
            return reply;
          }
          const response = readLookup(reply, requestId);
          attempt.settle(response);
          if (last || !repeatsLookup(request, response)) return response;
          again = 'other';
        } catch (error) {
          const code = codeOf(error);
          attempt.settle(code.endsWith('CANCELLED') ? 'stopped' : undefined);
          if (last || !needsNewSession(attempt, code)) throw error;
          again = 'smaller';
        }
      }
      return plain();
    },
    async *stream(request, requestId, window, session, cancel, conversation) {
      const linked = hasKeptResult(request) ? 'repeat' : session;
      const plain = () =>
        bridge.stream(request, requestId, window, linked, cancel);
      if (!supported || !conversation) return yield* plain();
      if (isSmall(request, conversation)) {
        const response = await aside(request, requestId, conversation);
        if (!response) return yield* plain();
        return yield { type: 'completed', response };
      }
      const attempt = answer(
        request,
        conversation,
        window,
        undefined,
        session === 'repeat',
      );
      if (!attempt) return yield* plain();
      const again = yield* streamed(request, attempt, requestId, cancel);
      if (!again) return;
      const second = answer(request, conversation, window, again)!;
      yield* streamed(request, second, requestId, cancel, true);
    },
    releaseConversation: release,
    continuesConversation: kept.continues,
  };
}

/** A request beside the turn, or the lookup of an answer the app stopped. */
const isSmall = (
  request: LanguageModelRequest,
  { aside }: AppleConversationInvocation,
) => aside || request.toolChoice === 'required';

/** The reply reached the limit of its request. It passes through unread: a cut lookup
 * may hold half an argument, and the provider reports the cut to the shared runtime. */
const wasCut = (
  { maxOutputTokens }: LanguageModelRequest,
  { outputTokenCount }: AppleNativeResponse,
) =>
  maxOutputTokens !== undefined &&
  outputTokenCount !== undefined &&
  outputTokenCount >= maxOutputTokens;

const codeOf = (error: unknown) => (error as { code?: string })?.code ?? '';
