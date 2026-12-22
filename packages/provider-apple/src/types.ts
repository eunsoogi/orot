import type {
  ConversationInvocation,
  LanguageModelRequest,
  LanguageModelResponse,
  NativeRequestHandoffFence,
} from '@orot/model-runtime';

export type AppleAvailabilityStatus =
  | 'available'
  | 'disabled'
  | 'modelNotReady'
  | 'unavailable'
  | 'unsupportedDevice'
  | 'unsupportedLanguage'
  | 'unsupportedOS'
  | 'entitlementRequired'
  | 'quotaExceeded';

export interface AppleModelAvailability {
  readonly status: AppleAvailabilityStatus;
  readonly detail?: string;
  /** Native local-model context size, not the remaining capacity of a session. */
  readonly contextWindowTokens?: number;
  readonly nativeContextAdmission?: boolean;
  /** This system can continue one session across the turns of a conversation. */
  readonly keepsConversationSession?: boolean;
}

export interface AppleCancellationSignal {
  readonly aborted: boolean;
  addEventListener(type: 'abort', listener: () => void): void;
  removeEventListener(type: 'abort', listener: () => void): void;
}

/** App-owned request fence. Neither the model nor the serialized bridge payload sees it. */
export type AppleNativeHandoffFence = NativeRequestHandoffFence;

export interface AppleGenerationOptions {
  readonly onTransportDispatch?: () => void;
  readonly nativeHandoffFence?: AppleNativeHandoffFence;
  readonly signal?: AppleCancellationSignal;
  readonly analysisContextWindow?: number;
  /** Ephemeral session continuity. Never included in the request or its identity. */
  readonly conversation?: ConversationInvocation;
  /** The only complete replies the caller accepts. Never part of the request. */
  readonly expectedReplies?: readonly string[];
  /** Ephemeral observation only. Never included in the request or its identity. */
  readonly watchLookupAnswer?: true;
  /** Ephemeral progress for the shared lookup-answer watchdog. */
  readonly onProgress?: (kind: 'text' | 'reasoning' | 'tool_arguments') => void;
  /** Ends only this request when the shared lookup-answer limit expires. */
  readonly callSignal?: AppleCancellationSignal;
}

export type AppleNativeStreamPacket =
  | { readonly type: 'snapshot'; readonly text: string }
  | { readonly type: 'completed'; readonly response: LanguageModelResponse }
  | { readonly type: 'cancelled' }
  | {
      readonly type: 'error';
      readonly code: string;
      readonly message: string;
      readonly status?: AppleAvailabilityStatus;
    };

/** What the native bridge may know about a live conversation request. */
export interface AppleConversationInvocation extends ConversationInvocation {
  readonly expectedReplies?: readonly string[];
}

export interface AppleFoundationModelsNativeBridge {
  getAvailability(): Promise<AppleModelAvailability>;
  generate(
    request: LanguageModelRequest,
    requestId: string,
    analysisWindow?: number,
    conversation?: AppleConversationInvocation,
  ): Promise<LanguageModelResponse>;
  stream(
    request: LanguageModelRequest,
    requestId: string,
    analysisWindow?: number,
    lookupSession?: 'fresh',
    /** Only the session flag is serialized. The iterator and watchdog share this JS-only stop. */
    cancelGeneration?: () => void,
    conversation?: AppleConversationInvocation,
  ): AsyncIterable<AppleNativeStreamPacket>;
  releaseConversation?(): void;
  cancel(requestId: string): void;
  retireToolCallback?(requestId: string, callId: string): Promise<unknown>;
}
