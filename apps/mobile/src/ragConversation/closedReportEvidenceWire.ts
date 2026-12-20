import type {
  JsonObject,
  LanguageModelMessage,
  LanguageModelRequest,
} from '@orot/model-runtime';
import type { ClosedEvidenceName } from './closedReportEvidenceNames';
import { isObject } from './taskHistory';
import { hasWholePossibilityIdentifier } from './possibilityEvidenceIdentifierProse';

const citationListHeading =
  'Allowed citation references (return citations as their evidenceId strings; do not invent IDs):\n';
const namesRule =
  'Use only the exact supplied display labels as evidence identifiers in the structured citation and support fields. Use a marked record label in prose only when it belongs to both fields. Do not invent record labels.';

function namesForSchema(
  schema: JsonObject,
  names: readonly string[],
): JsonObject | undefined {
  if (!isObject(schema.properties)) return;
  const p = schema.properties as JsonObject;
  const value = p.value;
  if (
    !isObject(p.citations) ||
    p.citations.type !== 'array' ||
    !isObject(value) ||
    !Array.isArray(value.anyOf)
  )
    return;
  const item = { type: 'string', enum: [...names] };
  let found = 0;
  const variants = value.anyOf.map(branch => {
    if (!isObject(branch) || !isObject(branch.properties)) return branch;
    const fields = branch.properties as JsonObject;
    const support = fields.supportingEvidenceIds;
    if (!isObject(support) || support.type !== 'array') return branch;
    found++;
    return {
      ...branch,
      properties: {
        ...fields,
        supportingEvidenceIds: { ...support, items: item },
      },
    };
  });
  if (found !== 1) return;
  return {
    ...schema,
    properties: {
      ...p,
      citations: { ...p.citations, items: item },
      value: { ...value, anyOf: variants },
    },
  };
}

export function projectClosedReportEvidenceWire(
  rows: readonly ClosedEvidenceName[],
  opaque: readonly string[],
) {
  return (request: LanguageModelRequest): LanguageModelRequest | undefined => {
    if (request.tools?.length || request.toolChoice === 'required') return;
    const messages: LanguageModelMessage[] = [];
    let bodies = 0;
    let lists = 0;
    const names = rows.map(row => row.name);
    try {
      for (const message of request.messages) {
        if (
          (message.role !== 'user' && message.role !== 'system') ||
          typeof message.content !== 'string'
        )
          return;
        const text = message.content;
        if (message.role === 'user' && text.startsWith(citationListHeading)) {
          const before: unknown = JSON.parse(
            text.slice(citationListHeading.length),
          );
          if (
            !Array.isArray(before) ||
            before.length !== rows.length ||
            before.some((id, index) => id !== rows[index]?.id)
          )
            return;
          lists++;
          messages.push({
            ...message,
            content: citationListHeading + JSON.stringify(names),
          });
        } else if (message.role === 'user' && text.startsWith('{')) {
          const body: unknown = JSON.parse(text);
          if (
            !isObject(body) ||
            !Array.isArray(body.evidence) ||
            !Array.isArray(body.coverage) ||
            body.evidence.length !== rows.length
          )
            return;
          const evidence = body.evidence.map((row: unknown, index) => {
            if (!isObject(row) || row.evidenceId !== rows[index]?.id)
              throw Error();
            return { ...row, evidenceId: rows[index]!.name };
          });
          const coverage = body.coverage.map((row: unknown) => {
            if (!isObject(row) || !Array.isArray(row.searchedSourceIds))
              throw Error();
            return {
              ...row,
              searchedSourceIds: row.searchedSourceIds.map(id => {
                const match = rows.find(entry => entry.source === id);
                if (!match) throw Error();
                return match.name;
              }),
            };
          });
          bodies++;
          messages.push({
            ...message,
            content: JSON.stringify({ ...body, evidence, coverage }),
          });
        } else messages.push(message);
      }
      if (bodies !== 1 || lists !== (request.responseFormat ? 1 : 0)) return;
      const schema =
        request.responseFormat &&
        namesForSchema(request.responseFormat.schema, names);
      if (request.responseFormat && !schema) return;
      const projected = {
        ...request,
        messages: [
          ...messages,
          { role: 'system' as const, content: namesRule },
        ],
        ...(request.responseFormat &&
          schema && { responseFormat: { ...request.responseFormat, schema } }),
      };
      // A protected source may literally contain text equal to an opaque alias.
      // Do not mutate such text to force projection; refuse it atomically instead.
      const wire = JSON.stringify([
        projected.messages,
        projected.responseFormat,
      ]);
      return opaque.some(id => hasWholePossibilityIdentifier(wire, id))
        ? undefined
        : projected;
    } catch {
      return;
    }
  };
}
