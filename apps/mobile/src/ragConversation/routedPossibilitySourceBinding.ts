import type { TaskResponderContract } from '@orot/agent-runtime';
import type { JsonObject, JsonValue } from '@orot/model-runtime';
import { isObject } from './taskHistory';
import { invalidSupportingEvidence } from './ownedPossibilityReportReferences';
import { narrowFinalResult } from './routedPossibilityPromptText';
import { routedPossibilitySourceBase } from './routedPossibilitySourceVersion';

const sourceSelection =
  'Select supplied evidence aliases once in supportingEvidenceIds for grounded or earlier-output results, never in the outer envelope or prose. Where exact literature or localClaims are required, those fields select the sources; do not also list supportingEvidenceIds. A plain clarification or refusal selects no source.';
const portableResult =
  'JSON only: {type:"result",value:{answerKind:"grounded",supportingEvidenceIds:["used source aliases"],answer:{observations:"...",explanations:"...",evidence:"...",unknowns:"...",nextSteps:"..."}}}. Include all five nonblank Korean body sections, without headings. Clarification/refusal: answerKind="conversation" and plain answer. Earlier output: answerKind="prior_output", plain answer and its supportingEvidenceIds.';

function sourceIds(value: unknown): readonly string[] | undefined {
  if (!isObject(value)) return;
  const mixed =
    Object.hasOwn(value, 'literature') || Object.hasOwn(value, 'localClaims');
  const hasSelection = Object.hasOwn(value, 'supportingEvidenceIds');
  if (value.answerKind === 'conversation')
    return mixed || hasSelection ? undefined : [];
  if (value.answerKind !== 'grounded' && value.answerKind !== 'prior_output')
    return;
  if (!mixed) {
    const ids = value.supportingEvidenceIds;
    if (
      !hasSelection ||
      !Array.isArray(ids) ||
      !ids.length ||
      ids.some(id => typeof id !== 'string' || !id) ||
      new Set(ids).size !== ids.length
    )
      return;
    return ids as string[];
  }
  if (hasSelection || value.answerKind !== 'grounded') return;
  const ids = new Set<string>();
  for (const field of ['localClaims', 'literature'] as const) {
    if (!Object.hasOwn(value, field)) continue;
    const rows = value[field];
    if (!Array.isArray(rows)) return;
    for (const row of rows) {
      if (
        !isObject(row) ||
        typeof row.evidenceId !== 'string' ||
        !row.evidenceId
      )
        return;
      ids.add(row.evidenceId);
    }
  }
  return ids.size ? [...ids] : undefined;
}

function withSourceSelection(branch: JsonObject) {
  if (!isObject(branch.properties) || !Array.isArray(branch.required))
    return branch;
  return {
    ...branch,
    required: [...branch.required, 'supportingEvidenceIds'],
    properties: {
      ...branch.properties,
      supportingEvidenceIds: {
        type: 'array',
        minItems: 1,
        uniqueItems: true,
        items: { type: 'string', minLength: 1 },
        description: 'Select the supplied aliases supporting this result.',
      },
    },
  } as JsonObject;
}

function selectBranch(schema: JsonObject, kinds: string[], title: string) {
  const properties = isObject(schema.properties) ? schema.properties : {};
  const kind = isObject(properties.answerKind) ? properties.answerKind : {};
  return {
    ...schema,
    title,
    properties: { ...properties, answerKind: { ...kind, enum: kinds } },
  } as JsonObject;
}

function sourceSchema(schema: JsonObject): JsonObject {
  const fields = schema.properties;
  if (isObject(fields) && ('literature' in fields || 'localClaims' in fields)) {
    const priorFields = { ...fields };
    delete priorFields.literature;
    delete priorFields.localClaims;
    return {
      anyOf: [
        selectBranch(schema, ['grounded', 'conversation'], 'CurrentSources'),
        withSourceSelection(
          selectBranch(
            { ...schema, properties: priorFields as JsonObject },
            ['prior_output'],
            'PriorOutput',
          ),
        ),
      ],
    };
  }
  if (!Array.isArray(schema.anyOf)) return schema;
  return {
    ...schema,
    anyOf: schema.anyOf.flatMap(branch => {
      if (!isObject(branch)) return [branch];
      if (branch.title === 'GroundedReport')
        return [withSourceSelection(branch as JsonObject)];
      if (branch.title !== 'PlainReply') return [branch];
      return [
        selectBranch(branch as JsonObject, ['conversation'], 'PlainReply'),
        withSourceSelection(
          selectBranch(branch as JsonObject, ['prior_output'], 'PriorOutput'),
        ),
      ];
    }),
  };
}

/** The same report task and shared binder keep the exact current references.
 * Do not auto-cite all inputs or change the fixed Overview owned-read writer. */
export function withRoutedPossibilitySourceBinding<T>(
  task: TaskResponderContract<T>,
): TaskResponderContract<T> {
  if (
    !routedPossibilitySourceBase(task.taskVersion) ||
    !task.createResultSchema
  )
    return task;
  return {
    ...task,
    systemPrompt: task.systemPrompt + ' ' + sourceSelection,
    embeddedResultCitationIds: sourceIds,
    createResultSchema: (...args) =>
      sourceSchema(task.createResultSchema!(...args)),
    createMessages(input, phase) {
      return task.createMessages(input, phase).map(message => {
        if (
          message.role !== 'user' ||
          typeof message.content !== 'string' ||
          !message.content.startsWith('{')
        )
          return message;
        const payload: unknown = JSON.parse(message.content);
        return isObject(payload) &&
          Object.hasOwn(payload, 'evidenceIdentifierUse')
          ? {
              ...message,
              content: JSON.stringify({
                ...payload,
                evidenceIdentifierUse: sourceSelection,
              }),
            }
          : message;
      });
    },
    closedPortableResultInstructions(input) {
      return task
        .closedPortableResultInstructions?.(input)
        ?.replace(narrowFinalResult, portableResult);
    },
    correctionInstructionForInvalidEnvelope(reason) {
      return task.correctionInstructionForInvalidEnvelope?.(reason)
        ? 'Return only type and value in the result. ' + sourceSelection
        : undefined;
    },
    correctionInstructionForInvalidResult(reason) {
      const instruction = task.correctionInstructionForInvalidResult?.(reason);
      if (!instruction) return;
      return (
        instruction.replace(
          'only in citations and structured source-reference fields',
          'only in the structured source selections',
        ) +
        ' ' +
        sourceSelection
      );
    },
    validateResult(value, input, citations) {
      // A provider may still put its exact aliases in the ordinary envelope.
      // The graph rebound those to current records, so they are the selection;
      // discarding the report only for that position would lose a valid result.
      if (
        isObject(value) &&
        (value.answerKind === 'grounded' ||
          value.answerKind === 'prior_output') &&
        !['supportingEvidenceIds', 'literature', 'localClaims'].some(field =>
          Object.hasOwn(value, field),
        ) &&
        citations?.length
      )
        return task.validateResult(value, input, citations);
      const ids = sourceIds(value);
      const selected = new Set(ids);
      // The graph has already rebound these aliases to exact current records.
      if (
        !ids ||
        !citations ||
        citations.length !== ids.length ||
        !citations.every(citation => selected.delete(citation.evidenceId)) ||
        selected.size
      )
        return { status: 'invalid', reason: invalidSupportingEvidence };
      if (!isObject(value) || !Object.hasOwn(value, 'supportingEvidenceIds'))
        return task.validateResult(value, input, citations);
      const report = { ...value } as Record<string, JsonValue>;
      delete report.supportingEvidenceIds;
      return task.validateResult(report, input, citations);
    },
  };
}
