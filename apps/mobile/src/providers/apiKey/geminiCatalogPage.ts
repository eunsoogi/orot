import { declaredContextWindow } from '../selection/contextWindow';
import type { ApiKeyWireFormat } from './apiKeyProviderTypes';
import {
  geminiWireHasConversationEvidence,
  geminiPhotoModelCapabilities,
} from './geminiPhotoModelCapabilities';
import {
  hasCatalogFailureSignal,
  isCatalogIdentity,
  isRecord,
  isSafeModelId,
} from './wireJson';

/** REST serializes camel case; ProtoJSON also permits the source field name.
 * Reject conflicting aliases instead of treating either as missing evidence. */
function nextPageToken(page: Record<string, unknown>) {
  const { nextPageToken: camel, next_page_token: snake } = page;
  for (const value of [camel, snake])
    if (
      value !== undefined &&
      (typeof value !== 'string' || value.length > 2048)
    )
      return null;
  if (camel !== undefined && snake !== undefined && camel !== snake)
    return null;
  return typeof camel === 'string'
    ? camel
    : typeof snake === 'string'
      ? snake
      : undefined;
}

function supportedMethods(row: Record<string, unknown>) {
  const parse = (value: unknown) =>
    value === undefined
      ? undefined
      : Array.isArray(value) && Array.from(value).every(isCatalogIdentity)
        ? new Set<string>(value)
        : null;
  const camel = parse(row.supportedGenerationMethods);
  const snake = parse(row.supported_generation_methods);
  if (camel === null || snake === null) return null;
  if (
    camel &&
    snake &&
    (camel.size !== snake.size || [...camel].some(method => !snake.has(method)))
  )
    return null;
  return camel ?? snake;
}

function rawModelRow(value: unknown) {
  if (!isRecord(value) || typeof value.name !== 'string') return false;
  const parts = value.name.split('/');
  // A different valid resource family is not a General or Decisions model.
  return (
    parts.length === 2 &&
    parts.every(isCatalogIdentity) &&
    (value.displayName === undefined ||
      typeof value.displayName === 'string') &&
    supportedMethods(value) !== null
  );
}

function accountRow(value: unknown) {
  if (
    !isRecord(value) ||
    typeof value.name !== 'string' ||
    !value.name.startsWith('models/')
  )
    return;
  const id = value.name.slice('models/'.length);
  if (!isSafeModelId(id) || !geminiWireHasConversationEvidence(id)) return;
  return {
    value,
    id,
    generates: supportedMethods(value)?.has('generateContent') === true,
  };
}

/** Before per-page filtering, remember raw contradictions for the exact
 * GenerateContent purpose. Repetition with the same capability is harmless.
 * The dedicated Decisions API uses a separate witness, not these methods. */
export function observeGeminiConversationMethods() {
  const unsupported = new Set<string>();
  return {
    observe(page: unknown) {
      if (!isRecord(page) || !Array.isArray(page.models)) return;
      for (const value of page.models) {
        const row = accountRow(value);
        if (row && !row.generates) unsupported.add(row.id);
      }
    },
    allows: (id: string) => !unsupported.has(id),
  };
}

/** Use documented response methods before attaching feature evidence. A
 * malformed continuation is not a usable complete account catalog. */
export const parseGeminiCatalogPage: ApiKeyWireFormat['parseModels'] = (
  json,
  authoritative,
) => {
  if (!isRecord(json)) return null;
  const token = nextPageToken(json);
  if (
    token === null ||
    (json.models !== undefined && !Array.isArray(json.models))
  )
    return null;
  const entries: unknown[] = Array.isArray(json.models) ? json.models : [];
  if (
    authoritative &&
    (hasCatalogFailureSignal(json) ||
      (json.has_more !== undefined && json.has_more !== false) ||
      // ProtoJSON may omit an empty repeated field. An unknown envelope is not
      // evidence of no models; accept only the known cursor field in that case.
      (json.models === undefined &&
        Object.keys(json).some(
          key => key !== 'nextPageToken' && key !== 'next_page_token',
        )) ||
      Array.from(entries).some(row => !rawModelRow(row)))
  )
    return null;
  const models = entries.flatMap(item => {
    const row = accountRow(item);
    if (!row?.generates) return [];
    const { id, value } = row;
    const displayName =
      typeof value.displayName === 'string' && value.displayName.trim()
        ? value.displayName.trim().slice(0, 200)
        : id;
    return [
      {
        id,
        displayName,
        ...declaredContextWindow(value.inputTokenLimit),
        ...geminiPhotoModelCapabilities(id),
      },
    ];
  });
  return token ? { models, nextPageToken: token } : { models };
};
