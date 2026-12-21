import type {
  LanguageModelProvider,
  MediaToolTurnPort,
  ProviderError,
} from '@orot/model-runtime';
import {
  connectionErrorKind,
  fetchApiHttpTransport,
  providerErrorFor,
} from './apiKeyHttp';
import type { ApiKeyProviderOptions } from './apiKeyLanguageModelProvider';
import type {
  ApiKeyWireFormat,
  SelectedApiDocument,
} from './apiKeyProviderTypes';

/** Conservative 10 MiB recipient budget for validated inline PDF or UTF-8 TXT documents. */
export const CONVERSATION_API_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;

export interface ApiDocumentSendInput {
  readonly document: SelectedApiDocument;
  readonly text: string;
  readonly signal: AbortSignal;
  readonly isCurrent: () => boolean;
  readonly beforeNativeStart?: () => boolean;
  readonly onFailure?: (error: ProviderError) => void;
}

export interface DirectFilePort {
  readonly model: string;
  readonly recipient: string;
  readonly maximumBytes: number;
  send(input: ApiDocumentSendInput): Promise<string | null>;
  /** Present only when the adapter can continue a turn after a tool call
   * without sending the document again. Absent means the port cannot take tools. */
  readonly toolTurns?: MediaToolTurnPort<ApiDocumentSendInput>;
}

const documentPorts = new WeakMap<LanguageModelProvider, DirectFilePort>();

/** A copied provider cannot inherit the original instance's approval-only document port. */
export function apiDocumentPort(provider: LanguageModelProvider) {
  return documentPorts.get(provider);
}

/** Binds a private approval-only document transport to a live API-key provider instance. */
export function bindApiDocument(
  provider: LanguageModelProvider,
  options: ApiKeyProviderOptions,
  build: NonNullable<ApiKeyWireFormat['documentRequest']>,
) {
  const {
    descriptor,
    modelId,
    requestKey,
    transport = fetchApiHttpTransport,
  } = options;
  const send: DirectFilePort['send'] = async ({
    document,
    text,
    signal,
    isCurrent,
    beforeNativeStart,
    onFailure,
  }) => {
    const current = () => !signal.aborted && isCurrent();
    const report = (error: ProviderError) => {
      if (!current()) return;
      try {
        onFailure?.(error);
      } catch {
        /* Failure observation must not alter return handling. */
      }
    };
    const validMedia =
      document.mediaType === 'application/pdf' ||
      document.mediaType === 'text/plain';
    const validBytes =
      Number.isSafeInteger(document.byteCount) &&
      document.byteCount > 0 &&
      document.byteCount <= CONVERSATION_API_DOCUMENT_MAX_BYTES &&
      Boolean(document.base64) &&
      (document.mediaType !== 'text/plain' ||
        (typeof document.utf8Text === 'string' &&
          document.utf8Text.length > 0));
    if (!validMedia || !validBytes || text.length > 4000 || !current()) {
      return null;
    }
    try {
      const key = await requestKey();
      if (!key) {
        report({
          code: 'credential_unavailable',
          message: `${descriptor.displayName} is not connected.`,
          retryable: false,
        });
        return null;
      }
      if (!current()) return null;
      const request = build(key, modelId, text, document);
      if (!current() || beforeNativeStart?.() === false || !current()) {
        return null;
      }
      const response = await transport(request, signal);
      if (!current()) return null;
      if (response.status < 200 || response.status >= 300) {
        report(
          providerErrorFor(
            descriptor.wire.classifyFailure(response.status, response.json),
            descriptor.displayName,
          ),
        );
        return null;
      }
      const result = descriptor.wire.parseGenerate(response.json, {
        messages: [],
      });
      if (!result.ok) {
        report(result.error);
        return null;
      }
      return result.value.finishReason === 'complete' &&
        !result.value.toolCalls.length
        ? result.value.text.trim() || null
        : null;
    } catch (error) {
      report(
        providerErrorFor(connectionErrorKind(error), descriptor.displayName),
      );
      return null;
    }
  };
  documentPorts.set(
    provider,
    Object.freeze({
      model: modelId,
      recipient: descriptor.recipient,
      maximumBytes: CONVERSATION_API_DOCUMENT_MAX_BYTES,
      send,
    }),
  );
}
