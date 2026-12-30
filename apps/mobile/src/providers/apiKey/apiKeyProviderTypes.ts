import type {
  LanguageModelCapabilities,
  LanguageModelRequest,
  LanguageModelResponse,
  ProviderResult,
  StructuredOutputFormat,
} from '@orot/model-runtime';
import type { TranslationKey } from '../../i18n';
import type { ModelCatalogLifecycle } from '../modelCatalogLifecycle';
import type { ModelCatalogResponseSignals } from '../modelCatalogResponseSignals';

/** Vendor API identifiers handled by the shared API-key provider. Each identifier is also
 * the persisted `providerId`, so it must never change once shipped. */
/** Non-secret provider-attested account route, stored with the same credential epoch. */
export type AnthropicWorkspaceScope = Readonly<{
  organizationId: string;
  workspaceId: string;
}>;

export type ApiKeyProviderId = 'anthropic-api' | 'gemini-api';

/** One HTTP exchange. Credentials live only in `headers`, never in the URL or body,
 * so URL logging or error reporting cannot reveal them. */
export interface ApiHttpRequest {
  readonly url: string;
  readonly method: 'GET' | 'POST';
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
}

export interface ApiHttpResponse {
  readonly status: number;
  /** Parsed JSON body, or `undefined` when the body was not valid JSON. */
  readonly json: unknown;
  /** Only the dedicated authenticated Anthropic metadata read may expose these scope IDs. */
  readonly accountIdentity?: {
    readonly organizationId?: string;
    readonly workspaceId?: string;
  };
  /** Present only for a complete-inventory transport, never ordinary sends. */
  readonly catalogPageSignals?: ModelCatalogResponseSignals;
}

/** Injectable transport; production uses `fetch`, tests use synthetic HTTP doubles. */
export type ApiHttpTransport = (
  request: ApiHttpRequest,
  signal?: AbortSignal,
) => Promise<ApiHttpResponse>;

/** User-facing connection states shared by every vendor. Vendor-specific HTTP codes are
 * mapped into these by each wire format, so feature code never branches on a vendor. */
export type ApiConnectionErrorKind =
  | 'invalid-key'
  | 'permission'
  | 'workspace-required'
  | 'quota'
  | 'rate-limited'
  | 'network'
  | 'unavailable'
  | 'invalid-request'
  | 'malformed';

export interface ApiModelSummary {
  readonly lifecycle?: ModelCatalogLifecycle;
  readonly contextWindowTokens?: number;
  readonly reportOutputMaximum?: number;
  readonly id: string;
  readonly displayName: string;
  readonly directPhoto?: true;
  readonly structuredPhoto?: true;
  readonly publicSearch?: true;
}

export interface ApiModelPage {
  readonly models: readonly ApiModelSummary[];
  readonly nextPageToken?: string;
}

export type ApiHttpStreamPacket =
  | { readonly type: 'open' }
  | { readonly type: 'lines'; readonly lines: readonly string[] }
  | {
      readonly type: 'httpError';
      readonly status: number;
      readonly body: string;
    }
  | { readonly type: 'end' }
  | { readonly type: 'failure' };

export interface ApiHttpStreamOptions {
  readonly onTransportDispatch?: () => void;
}

export type ApiHttpStreamTransport = (
  request: ApiHttpRequest,
  signal?: AbortSignal,
  options?: ApiHttpStreamOptions,
) => AsyncIterable<ApiHttpStreamPacket>;

export interface ApiKeyStreamDecoder {
  /** Returns only answer text deltas. Tool calls are held until the turn is complete. */
  push(json: unknown): readonly string[];
  /** Undefined means the connection ended before the vendor's terminal message. */
  finish(
    request: LanguageModelRequest,
  ): ProviderResult<LanguageModelResponse> | undefined;
}

export interface ApiKeyStreamWire {
  request(
    apiKey: string,
    modelId: string,
    request: LanguageModelRequest,
    document?: SelectedApiDocument,
  ): ApiHttpRequest;
  createDecoder(): ApiKeyStreamDecoder;
}

export interface SelectedApiDocument {
  readonly mediaType: 'application/pdf' | 'text/plain';
  readonly base64: string;
  readonly byteCount: number;
  /** UTF-8 text decoded from the validated original when mediaType is text/plain. */
  readonly utf8Text?: string;
}

/** Vendor wire format: pure request builders and response parsers with no I/O. */
export interface ApiKeyWireFormat {
  modelsRequest(apiKey: string, pageToken?: string): ApiHttpRequest;
  /** Optional selected-model facts for mandatory report wire parameters. */
  reportModelRequest?(apiKey: string, modelId: string): ApiHttpRequest;
  /** Returns `null` when the catalog body does not match the documented shape. */
  parseModels(json: unknown, authoritative?: boolean): ApiModelPage | null;
  generateRequest(
    apiKey: string,
    modelId: string,
    request: LanguageModelRequest,
    /** Sent once in this request. Only a provider bound to it passes one. */
    document?: SelectedApiDocument,
  ): ApiHttpRequest;
  parseGenerate(
    json: unknown,
    request: LanguageModelRequest,
  ): ProviderResult<LanguageModelResponse>;
  readonly stream?: ApiKeyStreamWire;
  /** Separate from generate so approval never grants access to conversation history. */
  readonly photoRequest?: (
    key: string,
    model: string,
    text: string,
    photos: readonly string[],
    responseFormat?: StructuredOutputFormat,
    /** Mandatory wire maximum only when declared by the selected model. */
    maxOutputTokens?: number,
  ) => ApiHttpRequest;
  /** The request builders place a verified PDF or UTF-8 TXT original inline. */
  readonly inlineDocuments?: true;
  readonly search?: {
    request(
      key: string,
      model: string,
      query: string,
      maxOutputTokens?: number,
    ): ApiHttpRequest;
    parse(
      json: unknown,
    ): ProviderResult<import('@orot/model-runtime').PublicWebSearchResponse>;
  };
  /** An exact documented inference refusal, not a connection/catalog diagnosis.
   * Undefined status means a real error event rather than an HTTP reply. */
  isContextRefusal?(status: number | undefined, json: unknown): boolean;
  classifyFailure(status: number, json: unknown): ApiConnectionErrorKind;
}

/** Features the app offers that a vendor API connection does not provide here.
 * They are shown as an explicit unsupported state rather than silently hidden. */
export type ApiKeyUnsupportedFeature =
  | 'streaming'
  | 'imageInput'
  | 'voice'
  | 'calendarClassification'
  | 'publicWebSearch';

export interface ApiKeyProviderDescriptor {
  readonly id: ApiKeyProviderId;
  /** Product name shown in settings, for example "Claude API". */
  readonly displayName: string;
  /** Exact receiving organization and service named in data-transfer consent. */
  readonly recipient: string;
  /** Device-only Keychain service that holds this vendor's key and consent epoch. */
  readonly keychainService: string;
  /** Vendor product named in the billing notice, for example "Claude". Copy takes it
   * from here so one vendor's plan never appears on another vendor's screen. */
  readonly subscriptionProduct: string;
  /** Organization that bills API usage to the key owner, for example "Anthropic". */
  readonly billingEntity: string;
  /** Official documentation page about API keys. */
  readonly documentationUrl: string;
  /** Official page where the key owner creates API keys, opened by the card link. */
  readonly keyPageUrl: string;
  /** Official documentation backing each supported capability. */
  readonly documentation: Readonly<
    Record<
      'conversation' | 'structuredOutput' | 'toolCalling' | 'models',
      string
    >
  >;
  readonly capabilities: LanguageModelCapabilities;
  readonly unsupportedFeatures: readonly ApiKeyUnsupportedFeature[];
  /** Vendor terms the user must see before connecting, as catalog keys. */
  readonly connectionNotices: readonly TranslationKey[];
  /** Vendor terms shown as a caution box on the model selection confirmation, where
   * consent is collected. Kept apart from connectionNotices: key-creation conditions
   * such as the paid-region line are not part of the transfer consent. */
  readonly selectionNotices: readonly TranslationKey[];
  readonly wire: ApiKeyWireFormat;
}
