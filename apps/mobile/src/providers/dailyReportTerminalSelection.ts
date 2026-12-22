import type {
  JsonObject,
  JsonValue,
  LanguageModelRequest,
} from '@orot/model-runtime';

const dailySelections = new WeakSet<LanguageModelRequest>();

/** Only the owned shared graph's exact selected remote adapter marks this terminal. */
export function bindDailyReportTaskTerminalSelection(
  request: LanguageModelRequest,
) {
  if (request.responseFormat?.name !== 'task_response') return request;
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
  if (!dailySelections.has(request) || !isJsonRecord(selection))
    return selection;
  const normalize = (value: JsonValue): JsonValue => {
    if (
      !isJsonRecord(value) ||
      !Object.hasOwn(value, 'analysis') ||
      value.analysis !== null
    )
      return value;
    const result = { ...value };
    delete result.analysis;
    return result;
  };
  if (selection.type !== 'result' || !Object.hasOwn(selection, 'value'))
    return selection;
  const value = normalize(selection.value!);
  return value === selection.value ? selection : { ...selection, value };
}
