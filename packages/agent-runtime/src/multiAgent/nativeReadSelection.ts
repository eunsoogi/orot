import type { JsonObject, LanguageModelResponse, ToolCall } from '@orot/model-runtime';
import type { DeclaredResultTool } from './declaredResultTools';
import type { EvidenceSearchTool, EvidenceSourceKind } from './evidenceContracts';

/** A tool parser rejects model input by returning nothing or by throwing. */
export function parsedToolInput(
  tool: Pick<EvidenceSearchTool, 'parseInput'> | undefined,
  value: unknown,
): JsonObject | undefined {
  try {
    return tool?.parseInput(value);
  } catch {
    return undefined;
  }
}

/** The runtime runs one lookup per reply. When a reply requests several offered
 * local reads, choose the first valid one. The others are neither run nor added
 * to the history, so the model can request them again with their own checks.
 * A tool that only answers its declared result can run nothing, so it gives way
 * to a read. Actions, external reads, unoffered names and reused identities stay
 * ambiguous: running only a part of them could differ from the request. */
export function selectNativeCall(
  response: LanguageModelResponse,
  reads: readonly EvidenceSearchTool[],
  requiredKind: EvidenceSourceKind | undefined,
  declaredResults: readonly DeclaredResultTool[] = [],
): { readonly call: ToolCall | undefined; readonly ambiguous: boolean } {
  const calls = response.toolCalls;
  if (calls.length === 1) return { call: calls[0], ambiguous: false };
  const offered = (call: ToolCall) =>
    reads.find((tool) => tool.id === call.name && tool.execution === 'local_read_only');
  if (
    new Set(calls.map((call) => call.id)).size !== calls.length ||
    !calls.every(
      (call) => call.id && (offered(call) || declaredResults.some((tool) => tool.id === call.name)),
    )
  )
    return { call: calls[0], ambiguous: true };
  const eligible = calls.filter(
    (call) =>
      offered(call) && (requiredKind === undefined || offered(call)?.sourceKind === requiredKind),
  );
  const valid = eligible.find((call) => parsedToolInput(offered(call), call.arguments));
  return { call: valid ?? eligible[0] ?? calls[0], ambiguous: false };
}
