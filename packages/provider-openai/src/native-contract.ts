import type { LanguageModelResponse } from '@orot/model-runtime';

export interface ChatGPTPlanModelDescriptor {
  readonly slug: string;
  readonly displayName: string;
  /** Locally validated transport eligibility, not a guarantee of account authorization. */
  readonly supportsMidTurnSteering?: boolean;
  /** Positive, exact transport/model capability only. Slug resemblance is not evidence. */
  readonly supportsDirectPhoto?: boolean;
}

export interface ChatGPTPlanMessage {
  readonly role: 'system' | 'user' | 'assistant';
  readonly content: string;
}

export type ChatGPTPlanInputMessage =
  | ChatGPTPlanMessage
  | {
      readonly type: 'function_call';
      readonly callID: string;
      readonly name: string;
      readonly arguments: string;
    }
  | { readonly type: 'function_call_output'; readonly callID: string; readonly output: string }
  | { readonly type: 'continuation_item'; readonly json: string };

export interface ChatGPTPlanToolDefinition {
  readonly type: 'function';
  readonly name: string;
  readonly description?: string;
  readonly parameters: Readonly<Record<string, unknown>>;
  readonly strict: false;
}

export interface ChatGPTPlanNativeToolCall {
  readonly id: string;
  readonly name: string;
  readonly arguments: string;
}

export interface ChatGPTPlanRequest {
  /** Process-local connection scope, consumed natively and never sent to the service. */
  readonly transportScope?: string;
  readonly model: string;
  readonly messages: readonly ChatGPTPlanInputMessage[];
  readonly tools?: readonly ChatGPTPlanToolDefinition[];
  readonly toolChoice?: 'required';
}

/** One private image request. There is deliberately no tool, history, URL or shared transport field. */
export interface ChatGPTPlanDirectPhotoRequest {
  readonly model: string;
  readonly directPhoto: Readonly<
    { text: string } & ({ jpegBase64: string } | { jpegBase64s: readonly string[] })
  >;
}

/** Public queries have no message/history or function-tool channel. */
export interface ChatGPTPlanPublicWebRequest {
  readonly model: string;
  readonly publicWebQuery: string;
}

export interface ChatGPTPlanWebSearchResult {
  readonly callCount: number;
  readonly citations: readonly { readonly url: string; readonly title: string }[];
}

export interface ChatGPTPlanNativeError {
  readonly message?: string;
  readonly kind?:
    | 'authentication'
    | 'unsupported_capability'
    | 'unsupported_input'
    | 'usage_limit'
    | 'usage_unavailable'
    | 'invalid_request'
    | 'malformed_response'
    | 'incomplete'
    | 'interrupted'
    | 'transport'
    | 'offline'
    | 'provider';
  readonly httpStatusCode?: number;
  readonly bodyShape?: string;
  readonly code?: string;
  readonly parameter?: string;
  readonly requestID?: string;
  readonly reason?: string;
  readonly bodyTruncated?: boolean;
}

export type ChatGPTPlanSteeringStatus = 'accepted' | 'applied' | 'pending' | 'failed';

export type ChatGPTPlanNativeEvent =
  | { readonly requestId: string; readonly type: 'response_started'; readonly responseId: string }
  | { readonly requestId: string; readonly type: 'steering_ready' }
  | { readonly requestId: string; readonly type: 'text_snapshot'; readonly text: string }
  | {
      readonly requestId: string;
      readonly type: 'steering';
      readonly submissionId: string;
      readonly status: ChatGPTPlanSteeringStatus;
      readonly steerId?: string;
    }
  | { readonly requestId: string; readonly type: 'text_delta'; readonly text: string }
  | {
      readonly requestId: string;
      readonly type: 'tool_call';
      readonly toolCall: ChatGPTPlanNativeToolCall;
    }
  | {
      readonly requestId: string;
      readonly type: 'completed';
      readonly text: string;
      /** Local native photo receipt; the owning receiver must validate it. */
      readonly photoTerminalReceipt?: unknown;
      readonly toolCalls?: readonly ChatGPTPlanNativeToolCall[];
      readonly continuationItems?: readonly string[];
      readonly webSearch?: ChatGPTPlanWebSearchResult;
      readonly usage?: LanguageModelResponse['usage'];
    }
  | { readonly requestId: string; readonly type: 'failed'; readonly error: ChatGPTPlanNativeError };

export interface ChatGPTPlanNativeBridge {
  listModels(issuedClientID: string): Promise<readonly ChatGPTPlanModelDescriptor[]>;
  subscribe(listener: (event: ChatGPTPlanNativeEvent) => void): () => void;
  startResponse(
    requestId: string,
    issuedClientID: string,
    request: ChatGPTPlanRequest,
  ): Promise<void>;
  /** Separate admitted transport; ordinary text start must not accept images. */
  startPhotoResponse?(
    requestId: string,
    issuedClientID: string,
    request: ChatGPTPlanDirectPhotoRequest,
    localOriginalSelections?: readonly string[],
  ): Promise<void>;
  /** Optional local echo only. Native must reprove and consume its own current exact ticket. */
  acknowledgePhotoTerminal?(requestId: string, receipt: string): Promise<void>;
  /** Opt-in same-connection Responses WebSocket path; never automatic SSE replay. */
  startSteerableResponse?(
    requestId: string,
    issuedClientID: string,
    request: ChatGPTPlanRequest,
  ): Promise<void>;
  steerResponse?(requestId: string, submissionId: string, text: string): Promise<void>;
  cancelResponse(requestId: string): void;
  startPublicWebSearch?(
    requestId: string,
    issuedClientID: string,
    request: ChatGPTPlanPublicWebRequest,
  ): Promise<void>;
}
