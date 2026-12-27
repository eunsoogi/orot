import type { BaseChatModelCallOptions } from '@langchain/core/language_models/chat_models';
import { readTerminalGenerationLimit } from '@orot/model-runtime';
import type {
  ProviderError,
  ProviderErrorCode,
  StructuredOutputFormat,
  ToolCall,
} from '@orot/model-runtime';

export interface NativeChatModelCallOptions extends BaseChatModelCallOptions {
  readonly maxOutputTokens?: number;
  readonly temperature?: number;
  readonly responseFormat?: StructuredOutputFormat;
  /** Per-call privacy opt-in; the adapter consumes this flag before provider dispatch. */
  readonly externalTelemetryEnabled?: boolean;
}

/** Preserve the provider's closed error classification without exposing its diagnostic payload. */
export class NativeChatModelError extends Error {
  readonly code: ProviderErrorCode;
  readonly retryable: boolean;
  readonly rejectedToolCall?: ToolCall;
  /** The provider named its context window as the end of this reply, so the request fit. */
  readonly filledDuringReply: boolean;
  constructor(error: ProviderError) {
    super(`Native model invocation failed (${error.code}).`);
    this.name = 'NativeChatModelError';
    this.code = error.code;
    this.retryable = error.retryable;
    this.rejectedToolCall = error.rejectedToolCall;
    this.filledDuringReply = readTerminalGenerationLimit(error) === 'context_window';
  }
}

/** Reject unsupported model controls with the same closed provider error shape. */
export function unsupportedNativeCallOption(): never {
  throw new NativeChatModelError({
    code: 'unsupported_capability',
    message: 'The invocation adapter does not support this option.',
    retryable: false,
  });
}

export function nativeModelFailure(error: unknown): {
  readonly errorCode: ProviderErrorCode;
  readonly rejectedToolCall?: ToolCall;
  readonly partialStream?: true;
} {
  if (!(error instanceof NativeChatModelError)) return { errorCode: 'internal_error' };
  const { code: errorCode, rejectedToolCall, filledDuringReply } = error;
  return {
    errorCode,
    ...(rejectedToolCall && { rejectedToolCall }),
    ...(filledDuringReply && { partialStream: true as const }),
  };
}

/** Expose only the trusted invocation classification to feature workflows. */
export function isNativeModelSafetyRefusal(error: unknown): boolean {
  return nativeModelFailure(error).errorCode === 'safety_refusal';
}

export function isOutputLengthLimited(error: unknown): boolean {
  return nativeModelFailure(error).errorCode === 'output_length_limit';
}

export function isNativeModelRateLimited(error: unknown): boolean {
  return nativeModelFailure(error).errorCode === 'rate_limited';
}
