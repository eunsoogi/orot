import type {
  EvidenceSearchTool,
  MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import {
  healthNumericObjectToolSchema,
  parseHealthNumericRequests,
} from '../healthEvidence/healthContext/numericRequest';
import { canonicalHealthNumericInput } from './healthContextToolInput';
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
export function reportReadRejection(
  code: Rule | Denial,
  feature: 'conversation' | 'daily-report' = 'conversation',
) {
  try {
    const daily = feature === 'daily-report';
    readProviderDiagnosticsBridge()?.report(
      daily ? 'daily_report' : 'rag',
      daily ? 'validation' : 'admission',
      daily ? 'daily_health_' + code : code,
    );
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

function sameCorrection(scope: JsonObject, detailOnly = false) {
  return (parsed: JsonObject) => {
    const same =
      stableJson(parsed) ===
      stableJson(detailOnly ? { ...scope, detail: parsed.detail } : scope);
    if (!same) reportReadRejection('scope_changed');
    return same;
  };
}

/** Only a caller that owns a task without requested numeric calculation can
 * correct a structurally unspecified optional field. Nonempty intent cannot be
 * erased, and a valid wire conversion must preserve the entire parsed scope. */
export function healthArgumentCorrection(
  raw: unknown,
  flat: unknown,
  tool: Pick<EvidenceSearchTool, 'parseInput'>,
  allowUnspecifiedNumeric = false,
) {
  const reason = healthArgumentRejectionRule(raw, flat);
  if (!object(flat)) {
    reportReadRejection(reason);
    return;
  }
  if (reason === 'window_scope' && flat.numeric !== undefined) {
    const equivalent = tool.parseInput(flat);
    if (equivalent) return sameCorrection(equivalent);
  }
  reportReadRejection(reason);
  if (reason === 'numeric_invalid' && allowUnspecifiedNumeric) {
    const { numeric, ...rest } = flat;
    const unspecified =
      numeric === null ||
      (typeof numeric === 'string' && !numeric.trim()) ||
      (object(numeric) && Object.keys(numeric).length === 0);
    if (!unspecified) return;
    const scope = tool.parseInput(rest);
    return scope ? sameCorrection(scope) : undefined;
  }
  // Only presentation detail may change. Let the offered reader resolve its
  // own defaults, including measurement-only heart rate and medication history.
  if (reason !== 'detail_invalid') return;
  const scope = tool.parseInput({ ...flat, detail: 'summary' });
  return scope ? sameCorrection(scope, true) : undefined;
}

/** The structured domain input is common. The wire also accepts the old compact
 * form, but both are decoded by the same parser before the tool is admitted. */
export function canonicalHealthNumericAdmission(
  inputSchema: JsonObject,
  parseDeclared: EvidenceSearchTool['parseInput'],
  allowUnspecifiedNumeric: boolean,
  onRejected: (value: unknown) => void,
): Pick<
  EvidenceSearchTool,
  | 'inputSchema'
  | 'nativeToolInputSchema'
  | 'parseInput'
  | 'nativeArgumentCorrection'
> {
  const properties = inputSchema.properties;
  const legacy = object(properties) ? properties.numeric : undefined;
  if (!object(properties) || !object(legacy))
    return { inputSchema, parseInput: parseDeclared };
  const structured = healthNumericObjectToolSchema();
  // The wire needs one guide, not a duplicate description for the object choice.
  const structuredChoice = { ...structured };
  Reflect.deleteProperty(structuredChoice, 'description');
  const parseInput = (value: unknown) => {
    const parsed = canonicalHealthNumericInput(parseDeclared(value));
    if (!parsed) onRejected(value);
    return parsed;
  };
  return {
    inputSchema: {
      ...inputSchema,
      properties: { ...properties, numeric: structured },
    },
    nativeToolInputSchema: {
      ...inputSchema,
      properties: {
        ...properties,
        numeric: {
          description:
            'Omit numeric unless the user explicitly requests a computed comparison or threshold count. Do not send empty objects, strings or placeholders.',
          anyOf: [structuredChoice, legacy],
        },
      },
    },
    parseInput,
    nativeArgumentCorrection: rejected =>
      healthArgumentCorrection(
        rejected,
        rejected,
        { parseInput },
        allowUnspecifiedNumeric,
      ),
  };
}
