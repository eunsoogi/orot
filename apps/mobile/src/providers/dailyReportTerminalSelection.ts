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

/** The request no longer asks for `analysis`. A model that adds it anyway still gave a
 * valid selection, so the field is dropped before the strict format check. Every other
 * field stays untouched for the original protocol and the source validator. */
export function withoutDailyReportAnalysis(
  request: LanguageModelRequest,
  selection: JsonValue,
): JsonValue {
  if (!dailySelections.has(request) || !isJsonRecord(selection))
    return selection;
  const { value } = selection;
  if (
    selection.type !== 'result' ||
    value === undefined ||
    !isJsonRecord(value) ||
    !Object.hasOwn(value, 'analysis')
  )
    return selection;
  const chosen = { ...value };
  delete chosen.analysis;
  return { ...selection, value: chosen };
}
