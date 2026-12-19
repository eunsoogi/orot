import type {
  JsonObject,
  JsonValue,
  LanguageModelRequest,
} from '@orot/model-runtime';

const dailySelections = new WeakSet<LanguageModelRequest>();

/** Mark only the live Daily final request without changing its approved JSON. */
export function bindDailyReportTerminalSelection(
  request: LanguageModelRequest,
) {
  if (request.responseFormat?.name !== 'DailyReportResult') return request;
  const bound = { ...request };
  dailySelections.add(bound);
  return bound;
}

/** JSON arrays are readonly in the model contract; the record guard excludes them. */
function isJsonRecord(value: JsonValue): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Null means no optional analysis. Leave selected indexes and every other field
 * untouched for the original protocol and the stock source/membership validator. */
export function withoutNullDailyReportAnalysis(
  request: LanguageModelRequest,
  selection: JsonValue,
): JsonValue {
  if (
    !dailySelections.has(request) ||
    !isJsonRecord(selection) ||
    !Object.hasOwn(selection, 'analysis') ||
    selection.analysis !== null
  )
    return selection;
  const value = { ...selection };
  delete value.analysis;
  return value;
}
