import { anthropicModelCapabilities } from './anthropicModelCapabilities';
import { declaredPositiveReportMaximum } from '@orot/model-runtime';
import { declaredContextWindow } from '../selection/contextWindow';
import type { ApiKeyWireFormat, ApiModelSummary } from './apiKeyProviderTypes';
import {
  hasCatalogFailureSignal,
  isCatalogIdentity,
  isRecord,
  isSafeModelId,
} from './wireJson';

function capability(value: unknown) {
  return (
    value === undefined ||
    (isRecord(value) && typeof value.supported === 'boolean')
  );
}

function capabilities(value: unknown) {
  if (value === undefined || value === null) return true;
  if (!isRecord(value)) return false;
  const { server_tools: tools } = value;
  return (
    capability(value.image_input) &&
    capability(value.structured_outputs) &&
    (tools === undefined || (isRecord(tools) && capability(tools.web_search)))
  );
}

function validModelRow(value: unknown) {
  return (
    isRecord(value) &&
    value.type === 'model' &&
    isCatalogIdentity(value.id) &&
    (value.lifecycle === undefined || isCatalogIdentity(value.lifecycle)) &&
    (value.display_name === undefined ||
      typeof value.display_name === 'string') &&
    capabilities(value.capabilities)
  );
}

const cursor = (value: unknown) =>
  value === undefined || value === null || isSafeModelId(value);

function pageBoundariesMatch(
  page: Record<string, unknown>,
  rows: readonly unknown[],
) {
  const first = rows[0];
  const last = rows.at(-1);
  if (page.first_id != null && (!isRecord(first) || page.first_id !== first.id))
    return false;
  if (page.last_id != null || page.has_more === true)
    return (
      isSafeModelId(page.last_id) && isRecord(last) && page.last_id === last.id
    );
  return true;
}

/** Trust returned lifecycle, not a planned date. A malformed raw row or a
 * partial page cannot prove that other models are absent from the account. */
export const parseAnthropicCatalogPage: ApiKeyWireFormat['parseModels'] = (
  json,
  authoritative,
) => {
  if (
    !isRecord(json) ||
    !Array.isArray(json.data) ||
    (json.has_more !== undefined && typeof json.has_more !== 'boolean') ||
    (json.has_more === undefined && json.last_id != null)
  )
    return null;
  if (
    authoritative &&
    (hasCatalogFailureSignal(json) ||
      !cursor(json.first_id) ||
      !cursor(json.last_id) ||
      (json.has_more === undefined && json.first_id != null) ||
      Array.from(json.data).some(row => !validModelRow(row)) ||
      !pageBoundariesMatch(json, json.data))
  )
    return null;

  // Deprecated models may still run for exact saved choices; never use a date
  // or unrecognized lifecycle as an adoption decision.
  const models = json.data.flatMap<ApiModelSummary>(entry =>
    isRecord(entry) &&
    entry.type === 'model' &&
    (entry.lifecycle === 'active' || entry.lifecycle === 'deprecated') &&
    isSafeModelId(entry.id)
      ? [
          {
            id: entry.id,
            lifecycle: entry.lifecycle,
            ...anthropicModelCapabilities(entry.capabilities),
            ...declaredContextWindow(entry.max_input_tokens),
            ...(authoritative
              ? declaredPositiveReportMaximum(entry.max_tokens)
              : {}),
            displayName:
              typeof entry.display_name === 'string' &&
              entry.display_name.trim()
                ? entry.display_name.trim().slice(0, 200)
                : entry.id,
          },
        ]
      : [],
  );
  if (json.has_more !== true) return { models };
  return isSafeModelId(json.last_id)
    ? { models, nextPageToken: json.last_id }
    : null;
};
