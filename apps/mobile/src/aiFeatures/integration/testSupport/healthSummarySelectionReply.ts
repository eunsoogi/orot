import { responseSchema } from './healthSummaryGenerationProviders';
import type { JsonObject, LanguageModelRequest } from '@orot/model-runtime';
import type { FinalReply } from './healthSummaryGenerationHarness';

/** Required fields with the first allowed value, as a schema-following model would. */
function firstAllowed(schema: JsonObject): unknown {
  if (Array.isArray(schema.enum)) return schema.enum[0];
  if (schema.anyOf) return firstAllowed((schema.anyOf as JsonObject[])[0]!);
  if (schema.type === 'object')
    return Object.fromEntries(
      ((schema.required ?? []) as string[]).map(key => [
        key,
        firstAllowed(
          ((schema.properties ?? {}) as Record<string, JsonObject>)[key] ?? {},
        ),
      ]),
    );
  if (schema.type === 'array') return [];
  return schema.type === 'string' ? '' : null;
}

/** A well-formed reply: the first statistic for every record selector, every
 * returned document included, and citations for exactly what is shown. */
export const healthSummarySelections: (
  schema: Parameters<FinalReply>[0],
  allowed?: Parameters<FinalReply>[1],
) => ReturnType<FinalReply> = schema => {
  const value = firstAllowed(
    (schema.properties as Record<string, JsonObject>).value!,
  ) as Record<string, Record<string, unknown>>;
  return {
    value,
    citations: [
      ...Object.keys(value.recordSummaries ?? {}),
      ...Object.keys(value.documentSummaries ?? {}),
    ],
  };
};

export function requestEvidence(messages: LanguageModelRequest['messages']) {
  for (const message of messages) {
    if (message.role !== 'user' || typeof message.content !== 'string')
      continue;
    const text = message.content;
    if (text.startsWith('Allowed citation references (')) {
      const ids: string[] = JSON.parse(text.split('\n').at(-1)!);
      if (ids.length === 1) return ids[0];
    }
    if (!text.startsWith('{')) continue;
    const payload = JSON.parse(text) as {
      records?: { evidenceId?: string; content?: string }[];
    };
    const source = payload.records?.find(row =>
      row.content?.startsWith('health_context: '),
    );
    if (source?.evidenceId) return source.evidenceId;
  }
}

// A covered but empty topic can precede the first meaningful source. The
// final schema, not the ordering of retrieval results, picks its selectors.
export function selectedSummaryFixtureReply(
  request: Pick<LanguageModelRequest, 'messages' | 'responseFormat'>,
): JsonObject | undefined {
  const schema = responseSchema(request);
  const value = (schema?.properties as JsonObject | undefined)?.value as
    JsonObject | undefined;
  if (
    !schema ||
    !(value?.properties as JsonObject | undefined)?.recordSummaries
  )
    return;
  const selection = healthSummarySelections(schema);
  if (!selection.citations.length)
    throw new Error('Expected a meaningful fixture record.');
  return {
    type: 'result',
    value: selection.value as JsonObject,
    citations: [...selection.citations],
  };
}

/** The same readiness decision for native guided and JSON-prompt transports.
 * This is not a report response, even when the request still offers read tools.
 */
export function summaryFixtureReady(
  request: Pick<LanguageModelRequest, 'messages' | 'responseFormat'>,
): JsonObject | undefined {
  const schema = responseSchema(request);
  const decision = (schema?.properties as JsonObject | undefined)?.decision as
    JsonObject | undefined;
  if (
    request.responseFormat?.name === 'revision_finalization_decision' ||
    (Array.isArray(decision?.enum) &&
      decision.enum.includes('ready_to_finalize') &&
      (schema?.required as unknown[] | undefined)?.includes('decision'))
  )
    return { decision: 'ready_to_finalize' };
}
