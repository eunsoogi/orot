import type { LanguageModelProvider } from '@orot/model-runtime';
import {
  apiDocumentPort,
  type DirectFilePort,
} from './apiKey/apiKeyDocumentMedia';

export type { DirectFilePort };

/** Resolve by live provider instance. Unsupported providers (Apple, ChatGPT Plan) return undefined. */
export function directFilePort(
  provider: LanguageModelProvider,
): DirectFilePort | undefined {
  return apiDocumentPort(provider);
}
