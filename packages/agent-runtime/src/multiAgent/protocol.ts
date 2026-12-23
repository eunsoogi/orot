import type {
  AllowedEvidenceScope,
  EvidenceBatch,
  EvidenceSearchTool,
  EvidenceNeed,
  EvidenceReference,
  MultiAgentBudget,
  TaskResponderContract,
  TaskResponderInput,
} from './contracts';
import { JsonOutputParser } from '@langchain/core/output_parsers';
import type { JsonObject } from '@orot/model-runtime';
import { referencesFromBatch } from './evidence';
import { guidedSchema } from './guidedSchema';
import { mayDeriveResultCitations, taskCitationSchema } from './citationSchema';
import { formatResearcherPrompt } from './prompts';

export type TaskRoleOutput<TResult> =
  | { readonly type: 'result'; readonly value: TResult; readonly citations: readonly unknown[] }
  | { readonly type: 'request_evidence'; readonly need: EvidenceNeed };

export interface ResearchPlan {
  readonly toolId: string;
  readonly sourceKind: string;
  readonly input: JsonObject;
}

const EVIDENCE_NEEDS: readonly EvidenceNeed[] = [
  'missing_coverage',
  'verify_conflict',
  'confirm_value',
  'other',
];

const jsonOutputParser = new JsonOutputParser<Record<string, unknown>>();

// Providers without native structured output still use the same local parsers and validators.
export async function parseJsonOutput(value: {
  readonly text: string;
  readonly structuredOutput?: unknown;
}): Promise<unknown> {
  if (value.structuredOutput !== undefined) return value.structuredOutput;
  // Parse complete model text with LangChain; envelope and task checks stay in their own domains.
  return jsonOutputParser.parse(value.text);
}

export function isEvidenceNeed(value: unknown): value is EvidenceNeed {
  return typeof value === 'string' && EVIDENCE_NEEDS.includes(value as EvidenceNeed);
}

export function taskResponseSchema<TResult>(
  contract: TaskResponderContract<TResult>,
  input?: TaskResponderInput,
  nativeResearch = false,
  jsonPrompt?: true,
): JsonObject {
  const ids = input?.evidence.items.map((item) => item.evidenceId) ?? [];
  const embedded = mayDeriveResultCitations(contract);
  const schema = {
    title: 'TaskResponse',
    description:
      'Choose a task result or a necessary evidence request using the task instructions and supplied evidence. ' +
      (input?.research
        ? `Research can be requested for this response: ${input.research.canRequestEvidence}. Scope and query consent remain separate.`
        : 'Research availability is unspecified; follow the task instructions.'),
    anyOf: [
      {
        title: 'RequestAdditionalEvidence',
        description:
          'Use only when the task permits additional search and current evidence cannot support its result. ' +
          (input?.research?.canRequestEvidence === false
            ? 'No further research handoff is available for this response.'
            : 'An empty evidence set is not a completed search; request missing supporting facts when research is available.'),
        type: 'object',
        additionalProperties: false,
        required: ['type', 'need'],
        properties: {
          type: { type: 'string', enum: ['request_evidence'] },
          need: { enum: EVIDENCE_NEEDS },
        },
      },
      {
        title: 'EvidenceGroundedResult',
        description:
          'Use when supplied evidence supports the task result, including task-defined uncertainty or clarification.',
        type: 'object',
        additionalProperties: false,
        required: embedded ? ['type', 'value'] : ['type', 'value', 'citations'],
        properties: {
          type: { type: 'string', enum: ['result'] },
          value: guidedSchema(
            input && contract.createResultSchema
              ? contract.createResultSchema(input, jsonPrompt)
              : contract.resultSchema,
          ),
          citations: taskCitationSchema(
            ids,
            contract.requireAllEvidenceCitations,
            contract.constrainCitationIds,
            embedded,
            Boolean(contract.appOwnedConsultedCitationIds),
          ),
        },
      },
    ],
  } as JsonObject;
  // Native tools own research turns. Tasks with no available research also generate
  // only a final result, avoiding an irrelevant union branch in guided generation.
  return nativeResearch || input?.research?.canRequestEvidence === false
    ? (schema.anyOf as JsonObject[])[1]!
    : schema;
}

export function researcherSchema(tools: readonly EvidenceSearchTool[]): JsonObject {
  return {
    anyOf: tools.map((tool) => ({
      title: 'SearchWith' + tool.id,
      description: tool.description,
      type: 'object',
      additionalProperties: false,
      required: ['toolId', 'sourceKind', 'input'],
      properties: {
        toolId: { type: 'string', enum: [tool.id] },
        sourceKind: { type: 'string', enum: [tool.sourceKind] },
        input: guidedSchema(tool.inputSchema),
      },
    })),
  } as JsonObject;
}

export function parseTaskOutput<TResult>(value: unknown): TaskRoleOutput<TResult> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const output = value as Record<string, unknown>;
  if (output.type === 'request_evidence' && isEvidenceNeed(output.need)) {
    if (Object.keys(output).some((key) => !['type', 'need'].includes(key))) return undefined;
    return { type: 'request_evidence', need: output.need };
  }
  if (output.type === 'result' && Array.isArray(output.citations) && 'value' in output) {
    if (Object.keys(output).some((key) => !['type', 'value', 'citations'].includes(key)))
      return undefined;
    return {
      type: 'result',
      value: output.value as TResult,
      citations: output.citations,
    };
  }
  return undefined;
}

export function parseResearchPlan(value: unknown): ResearchPlan | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const plan = value as Record<string, unknown>;
  if (
    typeof plan.toolId !== 'string' ||
    typeof plan.sourceKind !== 'string' ||
    !isJsonObject(plan.input)
  ) {
    return undefined;
  }
  if (Object.keys(plan).some((key) => !['toolId', 'sourceKind', 'input'].includes(key)))
    return undefined;
  return { toolId: plan.toolId, sourceKind: plan.sourceKind, input: plan.input };
}

function isJsonObject(value: unknown): value is JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  try {
    return JSON.stringify(value) !== undefined;
  } catch {
    return false;
  }
}

export function citationReferences(
  citations: readonly unknown[],
  evidence: EvidenceBatch,
): EvidenceReference[] | undefined {
  const allowed = referencesFromBatch(evidence);
  const result: EvidenceReference[] = [];
  for (const citation of citations) {
    // Guided providers return allowlisted IDs; bind them to exactly one current reference.
    if (typeof citation === 'string') {
      const matches = allowed.filter((reference) => reference.evidenceId === citation);
      if (
        matches.length !== 1 ||
        result.some((prior) => canonicalJson(prior) === canonicalJson(matches[0]))
      )
        return undefined;
      result.push(matches[0]!);
      continue;
    }
    if (!citation || typeof citation !== 'object' || Array.isArray(citation)) return undefined;
    const exact = allowed.find((reference) => canonicalJson(reference) === canonicalJson(citation));
    if (!exact || result.some((prior) => canonicalJson(prior) === canonicalJson(exact)))
      return undefined;
    result.push(exact);
  }
  return result;
}

export function buildTaskMessages<TResult>(
  contract: TaskResponderContract<TResult>,
  input: TaskResponderInput,
  guided = false,
  usesEmbeddedCitationIds = false,
): ReturnType<TaskResponderContract<TResult>['createMessages']> | undefined {
  const messages = contract.createMessages(input);
  for (const message of messages) {
    if (message.role !== 'system' && message.role !== 'user') return undefined;
  }
  // These contracts already carry each opaque ID in the task's own evidence representation.
  if (usesEmbeddedCitationIds || mayDeriveResultCitations(contract)) return messages;
  return [
    ...messages,
    {
      role: 'user',
      // Guided prompts supply IDs; full revision/locator data stays in local validation.
      content: `Allowed citation references (return citations as their evidenceId strings; do not invent IDs):\n${JSON.stringify(guided ? input.evidence.items.map((item) => item.evidenceId) : referencesFromBatch(input.evidence))}`,
    },
  ];
}

export function researcherPrompt(
  request: string,
  need: EvidenceNeed,
  tools: readonly EvidenceSearchTool[],
  allowedScope: AllowedEvidenceScope,
  budget: MultiAgentBudget,
): Promise<string> {
  return formatResearcherPrompt(request, need, tools, allowedScope, budget);
}

// Sorted keys make equality stable when provider JSON uses a different object-key order.
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'undefined';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(',')}}`;
}

export function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    bytes += codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4;
  }
  return bytes;
}
