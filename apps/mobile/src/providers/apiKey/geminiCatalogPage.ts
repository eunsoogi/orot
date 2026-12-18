import { declaredContextWindow } from '../selection/contextWindow';
import type { ApiKeyWireFormat } from './apiKeyProviderTypes';
import {
  geminiWireHasConversationEvidence,
  geminiPhotoModelCapabilities,
} from './geminiPhotoModelCapabilities';
import { isRecord, isSafeModelId } from './wireJson';

/** Use documented response methods before attaching feature evidence. A
 * malformed continuation is not a usable complete account catalog. */
export const parseGeminiCatalogPage: ApiKeyWireFormat['parseModels'] = json => {
  if (!isRecord(json)) return null;
  if (
    (json.models !== undefined && !Array.isArray(json.models)) ||
    (json.nextPageToken !== undefined &&
      (typeof json.nextPageToken !== 'string' ||
        json.nextPageToken.length > 2048))
  )
    return null;
  const entries: unknown[] = Array.isArray(json.models) ? json.models : [];
  const models = entries.flatMap(entry => {
    if (
      !isRecord(entry) ||
      typeof entry.name !== 'string' ||
      !entry.name.startsWith('models/') ||
      !Array.isArray(entry.supportedGenerationMethods) ||
      !entry.supportedGenerationMethods.includes('generateContent')
    )
      return [];
    const id = entry.name.slice('models/'.length);
    if (!isSafeModelId(id) || !geminiWireHasConversationEvidence(id)) return [];
    const displayName =
      typeof entry.displayName === 'string' && entry.displayName.trim()
        ? entry.displayName.trim().slice(0, 200)
        : id;
    return [
      {
        id,
        displayName,
        ...declaredContextWindow(entry.inputTokenLimit),
        ...geminiPhotoModelCapabilities(id),
      },
    ];
  });
  return typeof json.nextPageToken === 'string' && json.nextPageToken
    ? { models, nextPageToken: json.nextPageToken }
    : { models };
};
