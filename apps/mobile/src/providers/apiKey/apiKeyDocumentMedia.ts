import type { LanguageModelProvider } from '@orot/model-runtime';
import type { SelectedApiDocument } from './apiKeyProviderTypes';

/** Conservative 10 MiB recipient budget for validated inline PDF or UTF-8 TXT documents. */
export const CONVERSATION_API_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;

/**
 * The document capability an adapter declares for one live provider instance.
 * Its presence, never where the model runs, decides that a file travels as the
 * original.
 */
export interface DirectFilePort {
  readonly model: string;
  readonly recipient: string;
  /**
   * The same model with one original bound for one question. Every request it
   * makes carries the document once, inline. Nothing is uploaded, referenced or
   * marked for a vendor cache, and the original provider stays without it.
   * Returns null when the document is outside the declared formats or size.
   */
  withDocument(document: SelectedApiDocument): LanguageModelProvider | null;
}

const documentPorts = new WeakMap<LanguageModelProvider, DirectFilePort>();

/** A copied provider cannot inherit the original instance's document port. */
export function apiDocumentPort(provider: LanguageModelProvider) {
  return documentPorts.get(provider);
}

function admissibleDocument(document: SelectedApiDocument) {
  return (
    (document.mediaType === 'application/pdf' ||
      document.mediaType === 'text/plain') &&
    Number.isSafeInteger(document.byteCount) &&
    document.byteCount > 0 &&
    document.byteCount <= CONVERSATION_API_DOCUMENT_MAX_BYTES &&
    Boolean(document.base64) &&
    (document.mediaType !== 'text/plain' || Boolean(document.utf8Text))
  );
}

/** Declares inline documents for a live API-key provider instance. */
export function bindApiDocument(
  provider: LanguageModelProvider,
  route: Pick<DirectFilePort, 'model' | 'recipient'>,
  operations: (
    document: SelectedApiDocument,
  ) => Pick<LanguageModelProvider, 'generate' | 'stream'>,
) {
  documentPorts.set(
    provider,
    Object.freeze({
      ...route,
      withDocument: (document: SelectedApiDocument) =>
        admissibleDocument(document)
          ? { ...provider, ...operations(document) }
          : null,
    }),
  );
}
