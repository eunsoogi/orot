import type { LanguageModelDeclarations } from './languageModelGuidance';
import type { LanguageModelExecutionOptions } from './execution-options';
export type { LanguageModelExecutionOptions, NativeRequestHandoffFence } from './execution-options';
import type { PublicWebSearch } from './publicWebSearch';
export type ProviderId = string;
// Binary parts carry their original bytes. Transfer still requires recipient-specific consent.
type BinaryInputType = 'audio' | 'document' | 'image';
export type ProviderInputType = BinaryInputType | 'text';
export type JsonValue =
  boolean | null | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };
export type JsonObject = Readonly<Record<string, JsonValue>>;
export type ProviderErrorCode =
  | 'authentication_required'
  | 'credential_unavailable'
  | 'context_limit'
  | 'duplicate_provider'
  | 'internal_error'
  | 'malformed_response'
  | 'output_length_limit'
  | 'report_context_limit'
  | 'required_tool_missing'
  | 'response_stalled'
  | 'invalid_provider'
  | 'invalid_request'
  | 'provider_unavailable'
  | 'provider_catalog_refresh_required'
  | 'rate_limited'
  | 'safety_refusal'
  | 'unsupported_capability'
  | 'unsupported_input';
export interface ProviderError {
  readonly code: ProviderErrorCode;
  readonly message: string;
  readonly retryable: boolean;
  readonly rejectedToolSchema?: string;
  /** Present only when a provider preserves an explicit OS no-internet error. */
  readonly connectivity?: 'offline';
}
export type ProviderResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: ProviderError };
export function providerSuccess<T>(value: T): ProviderResult<T> {
  return { ok: true, value };
}
export function providerFailure<T = never>(error: ProviderError): ProviderResult<T> {
  return { ok: false, error };
}
export interface ProviderCapabilities {
  readonly inputTypes: readonly ProviderInputType[];
}
export interface LanguageModelCapabilities extends ProviderCapabilities, LanguageModelDeclarations {
  /** Optional trusted capacity of this exact selected model, including input and output. */
  readonly contextWindowTokens?: number;
  /** Window tokens one Conversation turn needs beside its saved history: instructions,
   * tools, response format, this turn's evidence and the reply. Saved history is
   * summarized before it grows into this room. Omitted means no declared need. */
  readonly conversationTurnReserveTokens?: number;
  /** True only when this selected transport/model can receive input during an active response. */
  readonly midTurnSteering?: boolean;
  readonly streaming: boolean;
  readonly structuredOutput: boolean;
  readonly toolCalling: boolean;
  /** Omitted controls are not requested; provider defaults remain authoritative. */
  readonly requestControls?: readonly ('maxOutputTokens' | 'temperature')[];
  /** False means guided/tool requests must use generate even when text can stream. */
  readonly structuredOutputStreaming?: boolean;
}
export interface TranscriptionCapabilities extends ProviderCapabilities {
  readonly streaming: boolean;
}
export type EmbeddingCapabilities = ProviderCapabilities;

export type LanguageModelInputPart =
  | { readonly type: 'text'; readonly text: string }
  | {
      readonly type: BinaryInputType;
      readonly data: Uint8Array;
      readonly mediaType: string;
    };

export interface ToolDefinition {
  readonly name: string;
  readonly description?: string;
  readonly inputSchema: JsonObject;
}

export interface ToolCall {
  readonly id: string;
  readonly name: string;
  readonly arguments: JsonObject;
}

export interface ToolCallResult {
  readonly toolCallId: string;
  readonly result: JsonValue;
}

export type LanguageModelMessage =
  | {
      readonly role: 'system' | 'user';
      readonly content: string | readonly LanguageModelInputPart[];
    }
  | {
      readonly role: 'assistant';
      readonly content: string;
      readonly toolCalls?: readonly ToolCall[];
    }
  | ({ readonly role: 'tool' } & ToolCallResult);
export interface StructuredOutputFormat {
  readonly name: string;
  readonly schema: JsonObject;
  /** Closed writers can bind source attribution entirely outside generated JSON. */
  readonly sourceAttribution?: 'application';
}
export interface LanguageModelRequest {
  readonly messages: readonly LanguageModelMessage[];
  readonly tools?: readonly ToolDefinition[];
  /** A disabled declaration is not permission to call it. Omission keeps the normal selection. */
  readonly toolChoice?: 'required' | 'none';
  /** Versioned Conversation writer only. The history blocks are earlier user
   * turns after the system messages; keep each cache boundary. Omitted means one block. */
  readonly conversationPrefix?: {
    readonly hasHistory: boolean;
    readonly historyBlocks?: number;
  };
  readonly responseFormat?: StructuredOutputFormat;
  readonly maxOutputTokens?: number;
  readonly temperature?: number;
}
export type LanguageModelFinishReason =
  'complete' | 'content_filtered' | 'length_limit' | 'tool_calls';

export interface LanguageModelResponse {
  readonly text: string;
  readonly toolCalls: readonly ToolCall[];
  readonly structuredOutput?: JsonValue;
  readonly finishReason: LanguageModelFinishReason;
  /** Provider-reported counts only. Absence means unavailable, never zero or an estimate. */
  readonly usage?: import('./tokenUsage').TokenUsage;
}

export type LanguageModelStreamEvent =
  | { readonly type: 'text_delta'; readonly text: string }
  /** Replaces the current partial response when a structured provider revises its snapshot. */
  | { readonly type: 'text_snapshot'; readonly text: string }
  | { readonly type: 'tool_call'; readonly toolCall: ToolCall }
  | { readonly type: 'completed'; readonly response: LanguageModelResponse };
export interface LanguageModelProvider {
  readonly kind: 'language-model';
  readonly id: ProviderId;
  readonly displayName: string;
  readonly capabilities: LanguageModelCapabilities;
  readonly reportOutputMaximum?: (modelId: string) => number | null | undefined;
  /** Optional isolated public-query transport; model/account policy can still reject a request. */
  readonly searchPublicWeb?: PublicWebSearch;
  /** Drop any context kept for a live conversation. Safe to call at any time. */
  readonly releaseConversation?: () => void;
  retireToolCallback?(
    response: LanguageModelResponse,
    callId: string,
  ): Promise<ToolCallbackRetirement>;
  generate(
    request: LanguageModelRequest,
    options?: LanguageModelExecutionOptions,
  ): Promise<ProviderResult<LanguageModelResponse>>;
  stream?(
    request: LanguageModelRequest,
    options?: LanguageModelExecutionOptions,
  ): AsyncIterable<ProviderResult<LanguageModelStreamEvent>>;
}
export type ToolCallbackRetirement = 'drained' | 'deadline' | 'unverified';
export interface AudioInput {
  readonly data: Uint8Array;
  readonly mediaType: string;
}
export interface TranscriptionRequest {
  readonly audio: AudioInput;
  readonly language?: string;
  /** Cancels an in-flight transcription when the caller no longer needs the result. */
  readonly signal?: AbortSignal;
}

export interface TranscriptionSegment {
  readonly startSeconds: number;
  readonly endSeconds: number;
  readonly text: string;
}

export interface TranscriptionResponse {
  readonly text: string;
  readonly language?: string;
  readonly segments?: readonly TranscriptionSegment[];
}

export type TranscriptionStreamEvent =
  | { readonly type: 'text_delta'; readonly text: string }
  | {
      readonly type: 'completed';
      readonly transcription: TranscriptionResponse;
    };

export interface TranscriptionProvider {
  readonly kind: 'transcription';
  readonly id: ProviderId;
  readonly displayName: string;
  readonly capabilities: TranscriptionCapabilities;
  transcribe(request: TranscriptionRequest): Promise<ProviderResult<TranscriptionResponse>>;
  stream?(request: TranscriptionRequest): AsyncIterable<ProviderResult<TranscriptionStreamEvent>>;
}

export interface EmbeddingRequest {
  readonly input: readonly string[];
}

export interface EmbeddingResponse {
  readonly vectors: readonly (readonly number[])[];
}

export interface EmbeddingProvider {
  readonly kind: 'embedding';
  readonly id: ProviderId;
  readonly displayName: string;
  readonly capabilities: EmbeddingCapabilities;
  embed(request: EmbeddingRequest): Promise<ProviderResult<EmbeddingResponse>>;
}

export interface ProviderCredential {
  readonly scheme: 'api-key' | 'bearer';
  readonly secret: string;
  readonly expiresAt?: string;
}

export interface CredentialProvider {
  getCredential(providerId: ProviderId): Promise<ProviderResult<ProviderCredential | null>>;
}

export type TelemetryOperation =
  | 'embedding.embed'
  | 'language-model.generate'
  | 'language-model.stream'
  | 'transcription.stream'
  | 'transcription.transcribe';

export type TelemetryOutcome = 'cancelled' | 'error' | 'success';

// External telemetry carries operation metadata only; request and user identities stay in the caller.
export interface TelemetryEvent {
  readonly operation: TelemetryOperation;
  readonly outcome: TelemetryOutcome;
  readonly durationMs: number;
  readonly errorCode?: ProviderErrorCode;
}

// A sink receives only the closed telemetry event, never a provider request or credential.
export interface TelemetrySink {
  record(event: TelemetryEvent): void | Promise<void>;
}
