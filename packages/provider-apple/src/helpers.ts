import { carryTerminalGenerationLimit } from '@orot/model-runtime';
import type {
  LanguageModelInputPart,
  LanguageModelRequest,
  LanguageModelResponse,
  ProviderError,
} from '@orot/model-runtime';
import type {
  AppleAvailabilityStatus,
  AppleConversationInvocation,
  AppleGenerationOptions,
  AppleModelAvailability,
  AppleNativeStreamPacket,
  AppleRequestSession,
} from './types';

export function validateRequest(request: LanguageModelRequest): ProviderError | undefined {
  if (!request || !Array.isArray(request.messages) || request.messages.length === 0) {
    return {
      code: 'invalid_request',
      message: 'At least one message is required.',
      retryable: false,
    };
  }
  const unsupported = request.messages.some((message) => {
    if (message.role === 'tool' || typeof message.content === 'string') return false;
    return (message.content as readonly LanguageModelInputPart[]).some(
      (part) => part.type !== 'text',
    );
  });
  return unsupported
    ? {
        code: 'unsupported_input',
        message: 'Apple Foundation Models accepts text input only.',
        retryable: false,
      }
    : undefined;
}

export function appleConversation({
  conversation,
  expectedReplies,
}: AppleGenerationOptions): AppleConversationInvocation | undefined {
  return conversation && expectedReplies ? { ...conversation, expectedReplies } : conversation;
}

export function analysisArguments(options: AppleGenerationOptions): [number?, 'repeat'?] {
  const window = options.analysisContextWindow;
  if (options.repeated) return [window, 'repeat'];
  return window === undefined ? [] : [window];
}

export function generateArguments(
  options: AppleGenerationOptions,
): [number?, 'repeat'?, AppleConversationInvocation?] {
  const conversation = appleConversation(options);
  const [window, session] = analysisArguments(options);
  return conversation ? [window, session, conversation] : analysisArguments(options);
}

/** `owned` streams end their native request through `cancel`; so does a live conversation. */
export function streamArguments(
  options: AppleGenerationOptions,
  session: AppleRequestSession | undefined,
  cancel: () => void,
  owned?: boolean,
): [number?, AppleRequestSession?, (() => void)?, AppleConversationInvocation?] {
  const conversation = appleConversation(options);
  const { analysisContextWindow } = options;
  if (conversation) return [analysisContextWindow, session, cancel, conversation];
  return owned ? [analysisContextWindow, session, cancel] : analysisArguments(options);
}

export function appleAvailabilityFailure(
  availability: AppleModelAvailability,
  analysisWindow?: number,
): ProviderError | undefined {
  if (availability.status !== 'available') return unavailableFailure(availability.status);
  if (analysisWindow !== undefined && availability.nativeContextAdmission !== true)
    return unavailableFailure('unavailable');
  return undefined;
}

export function unavailableFailure(status: AppleAvailabilityStatus): ProviderError {
  return {
    code: 'provider_unavailable',
    message: 'Apple Foundation Models is unavailable: ' + status,
    retryable: status === 'modelNotReady',
  };
}

type NativeError = {
  code?: unknown;
  message?: unknown;
  status?: unknown;
  userInfo?: { status?: unknown };
};
const nativeStatus = (value: NativeError | undefined) => value?.status ?? value?.userInfo?.status;
const localAnalysisNotReady = new WeakSet<ProviderError>();

/** The app's owned local analysis may distinguish a confirmed zero without
 * changing the error code, exposing bridge metadata, or interpreting SDK prose. */
export function isAppleAnalysisContextNotReady(error: ProviderError): boolean {
  return localAnalysisNotReady.has(error);
}

export function nativeBridgeFailure(error: unknown, localAnalysis?: number): ProviderError {
  const failure = nativeFailure(error);
  if (
    typeof localAnalysis === 'number' &&
    Number.isSafeInteger(localAnalysis) &&
    localAnalysis >= 1 &&
    localAnalysis <= 8192 &&
    failure.code === 'context_limit' &&
    nativeStatus(error as NativeError | undefined) === 'modelNotReady'
  )
    localAnalysisNotReady.add(failure);
  return failure;
}

export function nativeFailure(error: unknown): ProviderError {
  const value = error as NativeError | undefined;
  const code = typeof value?.code === 'string' ? value.code : '';
  const message =
    typeof value?.message === 'string' ? value.message : 'Apple model request failed.';
  const status = nativeStatus(value);
  if (code === 'APPLE_MODEL_UNAVAILABLE' && isAvailabilityStatus(status)) {
    return unavailableFailure(status);
  }
  // The native tag, not the SDK's free-form details, proves this failure.
  if (code === 'CONTEXT_LIMIT_EXCEEDED') {
    return {
      code: 'context_limit',
      message: 'The selected Apple model context was exceeded.',
      retryable: false,
    };
  }
  // The SDK reported that it ended this reply early. No caller may take its text for complete.
  if (code === 'INCOMPLETE_REPLY') {
    return carryTerminalGenerationLimit(
      {
        code: 'output_length_limit',
        message: 'The Apple model reply is not complete.',
        retryable: false,
      },
      'generation_length',
    );
  }
  if (code === 'PCC_QUOTA_EXCEEDED') return { code: 'rate_limited', message, retryable: false };
  if (code === 'PCC_NETWORK_UNAVAILABLE' || code === 'PCC_SERVICE_UNAVAILABLE') {
    return { code: 'provider_unavailable', message, retryable: true };
  }
  // Native safety decisions are distinct from unsupported modalities or malformed app requests.
  if (code === 'SAFETY_REFUSAL') return { code: 'safety_refusal', message, retryable: false };
  if (code === 'UNSUPPORTED_INPUT') return { code: 'unsupported_input', message, retryable: false };
  if (code === 'UNSUPPORTED_CAPABILITY')
    return { code: 'unsupported_capability', message, retryable: false };
  if (code === 'INVALID_REQUEST') return { code: 'invalid_request', message, retryable: false };
  return { code: 'internal_error', message, retryable: false };
}

export function abortError(): Error {
  const error = new Error('Apple Foundation Models request was cancelled.');
  error.name = 'AbortError';
  return error;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function isAvailabilityStatus(value: unknown): value is AppleAvailabilityStatus {
  return (
    value === 'available' ||
    value === 'disabled' ||
    value === 'modelNotReady' ||
    value === 'unavailable' ||
    value === 'unsupportedDevice' ||
    value === 'unsupportedLanguage' ||
    value === 'unsupportedOS' ||
    value === 'entitlementRequired' ||
    value === 'quotaExceeded'
  );
}

/** Decode the terminal packet at the Apple adapter boundary, before workflow projection. */
export function nativeStreamPacket(
  packet: AppleNativeStreamPacket,
  localAnalysis?: number,
): {
  readonly text?: string;
  readonly response?: LanguageModelResponse;
  readonly failure?: ProviderError;
} {
  if (packet.type === 'snapshot') return { text: packet.text };
  if (packet.type === 'completed') return { response: packet.response };
  if (packet.type === 'cancelled') {
    return {
      failure: {
        code: 'internal_error',
        message: 'Apple Foundation Models cancelled the stream.',
        retryable: false,
      },
    };
  }
  return { failure: nativeBridgeFailure(packet, localAnalysis) };
}
