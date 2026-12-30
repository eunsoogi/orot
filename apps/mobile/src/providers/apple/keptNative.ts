import type { LanguageModelRequest } from '@orot/model-runtime';
import type {
  AppleConversationInvocation,
  AppleNativeResponse,
  AppleNativeStreamPacket,
} from '@orot/provider-apple';
import type { KeptAttempt } from './keptConversation';
import type { AppleNativeRequest } from './schema';

/** The native calls of one kept session. */
export interface KeptTransport {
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
export const notStarted = [
  'KEPT_SESSION_UNAVAILABLE',
  'CONTEXT_LIMIT_EXCEEDED',
];

/** Ask the same question once more in a new, smaller session. Large evidence can
 * overflow one that also holds the instructions of small tasks, and a stopped
 * answer can leave the session busy. */
export const needsNewSession = (
  { canShrink }: KeptAttempt,
  code: string,
  shown = false,
) =>
  code === 'KEPT_SESSION_UNAVAILABLE' ||
  (canShrink && !shown && code === 'CONTEXT_LIMIT_EXCEEDED');

/** A request beside the turn, or the lookup of an answer the app stopped. */
export const isSmall = (
  request: LanguageModelRequest,
  { aside }: AppleConversationInvocation,
) => aside || request.toolChoice === 'required';

/** The reply reached the limit of its request. It passes through unread: a cut lookup
 * may hold half an argument, and the provider reports the cut to the shared runtime. */
export const wasCut = (
  { maxOutputTokens }: LanguageModelRequest,
  { outputTokenCount }: AppleNativeResponse,
) =>
  maxOutputTokens !== undefined &&
  outputTokenCount !== undefined &&
  outputTokenCount >= maxOutputTokens;

export const codeOf = (error: unknown) =>
  (error as { code?: string })?.code ?? '';
