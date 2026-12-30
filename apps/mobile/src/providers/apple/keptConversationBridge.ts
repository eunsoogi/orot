import type {
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import type {
  AppleConversationInvocation,
  AppleFoundationModelsNativeBridge,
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
import {
  codeOf,
  isSmall,
  needsNewSession,
  notStarted,
  wasCut,
  type KeptTransport,
} from './keptNative';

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
    if (!attempt) drop();
    return attempt;
  }

  function drop() {
    kept.drop();
    native.release();
  }

  let releases = 0;
  function release() {
    releases += 1;
    drop();
  }

  /** What a release during one request means for the rest of it. */
  function opened({ isCurrent }: AppleConversationInvocation) {
    const began = releases;
    return {
      /** A released conversation must not get a new session. */
      current: () => releases === began && isCurrent?.() !== false,
      /** The native side can open the session of a started request after the
       * release, so release once more unless another conversation holds one. */
      settle() {
        if (releases !== began && !kept.held()) native.release();
      },
    };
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
      if (!supported || !conversation || conversation.isCurrent?.() === false)
        return plain();
      if (isSmall(request, conversation))
        return (
          (await aside(request, requestId, conversation)) ?? (await plain())
        );
      const open = opened(conversation);
      let again: KeptRetry | undefined;
      try {
        for (const last of [false, true]) {
          if (again && !open.current()) break;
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
      } finally {
        open.settle();
      }
      return plain();
    },
    async *stream(request, requestId, window, session, cancel, conversation) {
      const linked = hasKeptResult(request) ? 'repeat' : session;
      const plain = () =>
        bridge.stream(request, requestId, window, linked, cancel);
      if (!supported || !conversation || conversation.isCurrent?.() === false)
        return yield* plain();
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
      const open = opened(conversation);
      try {
        const again = yield* streamed(request, attempt, requestId, cancel);
        if (!again) return;
        if (open.current()) {
          const second = answer(request, conversation, window, again)!;
          yield* streamed(request, second, requestId, cancel, true);
          return;
        }
      } finally {
        open.settle();
      }
      yield* plain();
    },
    releaseConversation: release,
    continuesConversation: kept.continues,
  };
}
