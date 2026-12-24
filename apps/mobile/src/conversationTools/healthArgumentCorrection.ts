import type {
  EvidenceSearchTool,
  MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import { parseHealthNumericRequests } from '../healthEvidence/healthContext/numericRequest';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';
import { readProviderDiagnosticsBridge } from '../providers/diagnostics';
import {
  HEALTH_CONTEXT_TOPICS,
  type HealthContextTopic,
} from '../healthEvidence/healthContext/types';

type Denial = Parameters<
  NonNullable<MultiAgentWorkflowOptions['onNativeToolDenial']>
>[0];
type Rule =
  | 'object_shape'
  | 'exclusive_period'
  | 'period_shape'
  | 'unknown_field'
  | 'days_invalid'
  | 'topics_invalid'
  | 'detail_invalid'
  | 'numeric_invalid'
  | 'window_scope'
  | 'scope_changed';

// Only trusted fixed labels cross the diagnostics boundary, never field names supplied by a model.
export function reportReadRejection(code: Rule | Denial) {
  try {
    readProviderDiagnosticsBridge()?.report('rag', 'admission', code);
  } catch {
    // A failed diagnostic cannot grant or block a read.
  }
}

function object(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function healthArgumentRejectionRule(raw: unknown, flat: unknown): Rule {
  if (!object(raw)) return 'object_shape';
  if (
    ['days', 'window', 'period'].filter(key => Object.hasOwn(raw, key)).length >
    1
  )
    return 'exclusive_period';
  if (!object(flat)) return 'period_shape';
  if (
    Object.keys(flat).some(
      key => !['days', 'window', 'topics', 'numeric', 'detail'].includes(key),
    )
  )
    return 'unknown_field';
  if (
    flat.days !== undefined &&
    (typeof flat.days !== 'number' ||
      !Number.isSafeInteger(flat.days) ||
      flat.days < 1)
  )
    return 'days_invalid';
  if (
    flat.topics !== undefined &&
    (!Array.isArray(flat.topics) ||
      !flat.topics.length ||
      flat.topics.length > 5 ||
      flat.topics.some(
        topic => !HEALTH_CONTEXT_TOPICS.includes(topic as HealthContextTopic),
      ))
  )
    return 'topics_invalid';
  if (
    flat.detail !== undefined &&
    (typeof flat.detail !== 'string' ||
      !['summary', 'daily', 'weekly'].includes(flat.detail))
  )
    return 'detail_invalid';
  if (flat.numeric !== undefined && !parseHealthNumericRequests(flat.numeric))
    return 'numeric_invalid';
  return 'window_scope';
}

/** An invalid argument is never a reason to widen a request to all records.
 * Keep every identifiable scope boundary. Conflicting or unrecognizable
 * periods cannot be repaired by guessing which part the user intended. */
export function healthArgumentCorrection(
  raw: unknown,
  flat: unknown,
  tool: Pick<EvidenceSearchTool, 'parseInput'>,
) {
  const reason = healthArgumentRejectionRule(raw, flat);
  reportReadRejection(reason);
  // Only presentation detail may change. Let the offered reader resolve its
  // own defaults, including measurement-only heart rate and medication history.
  if (reason !== 'detail_invalid' || !object(flat)) return;
  const scope = tool.parseInput({ ...flat, detail: 'summary' });
  if (!scope) return;
  return (parsed: JsonObject) => {
    const same =
      stableJson(parsed) === stableJson({ ...scope, detail: parsed.detail });
    if (!same) reportReadRejection('scope_changed');
    return same;
  };
}
