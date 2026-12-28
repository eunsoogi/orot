import {
  conversationNativeToolDefinition,
  createLiveToolManifest,
} from '@orot/agent-runtime';
import { healthContextToolDefinition } from '../conversationTools/healthContextToolDefinition';
import { parseHealthContextToolInput } from '../conversationTools/healthContextToolInput';
import { HEALTH_CONTEXT_TOPICS } from '../healthEvidence/healthContext/types';
import { jsonByteLength } from '../aiFeatures/integration/evidenceUtils';
import {
  createStockLiveToolCatalog,
  liveArgumentLimit,
  liveResultLimit,
  type StockLiveToolDescriptor,
} from './stockLiveToolCatalog';

const definition = healthContextToolDefinition('rag');
const [declaration] =
  createLiveToolManifest([conversationNativeToolDefinition(definition)])
    ?.declarations ?? [];
if (!declaration) throw new Error('Missing canonical health declaration.');

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Code names joined by underscores. Free text is never a gap of a health read.
 * Native has the same rule. */
export const isLiveHealthGap = (gap: unknown) =>
  typeof gap === 'string' && /^[a-z0-9]+(?:_[a-z0-9]+)+$/u.test(gap);

/** Matches the native health result; this is validation, not approval. A
 * complete read has no gap, and an unavailable one has no item. */
function acceptsHealthResult(serialized: string) {
  const value: unknown = JSON.parse(serialized);
  if (
    jsonByteLength(value) > liveResultLimit ||
    !record(value) ||
    Object.keys(value).length !== (value.unavailable === true ? 5 : 4) ||
    value.tool !== definition.id ||
    typeof value.complete !== 'boolean' ||
    !Array.isArray(value.gaps) ||
    !value.gaps.every(isLiveHealthGap) ||
    !Array.isArray(value.items) ||
    (value.complete && value.gaps.length > 0) ||
    (value.unavailable === true &&
      (value.complete || value.items.length > 0)) ||
    value.items.length > HEALTH_CONTEXT_TOPICS.length
  )
    return false;
  const identities = new Set<string>();
  for (const item of value.items as unknown[]) {
    if (
      !record(item) ||
      Object.keys(item).length !== 3 ||
      typeof item.evidenceId !== 'string' ||
      !item.evidenceId ||
      identities.has(item.evidenceId) ||
      typeof item.evidenceRevision !== 'string' ||
      !item.evidenceRevision ||
      typeof item.content !== 'string' ||
      !item.content
    )
      return false;
    identities.add(item.evidenceId);
  }
  return true;
}

/** The canonical health descriptor; every Live common catalog starts with it. */
export const liveStockHealthDescriptor: StockLiveToolDescriptor = {
  declaration,
  arguments: {
    maxCodeUnits: liveArgumentLimit,
    acceptsExact: serialized =>
      Boolean(parseHealthContextToolInput(JSON.parse(serialized), true)),
  },
  result: {
    maxCodeUnits: liveResultLimit,
    acceptsExact: acceptsHealthResult,
  },
};

export const liveStockHealthCatalog = createStockLiveToolCatalog(
  'canonical-health-context-v3',
  [liveStockHealthDescriptor],
);
