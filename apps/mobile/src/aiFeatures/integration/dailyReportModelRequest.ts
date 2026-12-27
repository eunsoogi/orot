import type {
  LanguageModelRequest,
  StructuredOutputFormat,
  ToolDefinition,
} from '@orot/model-runtime';
import {
  dailyReportModelPrompt,
  withDailyReadGuidance,
} from './dailyReportModelPrompt';
import type {
  ReportModelContext,
  ReportModelFact,
} from './dailyReportModelAnalysis';

const nonnegative = { type: 'integer', minimum: 0 } as const;
const indexes = {
  type: 'array',
  items: nonnegative,
  minItems: 1,
  maxItems: 8,
} as const;

// One Daily Report service contract for structured and prompt-only adapters.
// It asks only for the chosen facts: the app writes every sentence of the report.
// Exact source membership and uniqueness stay in the validator.
export const dailyReportResponseFormat: StructuredOutputFormat = {
  name: 'DailyReportResult',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['indexes'],
    properties: { indexes },
  },
};

/** Freeze the exact fact order and role that are approved and sent to the selected model. */
export function buildDailyReportModelRequest(input: {
  readonly selected?: {
    readonly provider: {
      readonly capabilities: { readonly structuredOutput: boolean };
    };
  };
  readonly reportContext?: ReportModelContext;
  readonly facts: readonly ReportModelFact[];
  readonly tools?: readonly ToolDefinition[];
}): LanguageModelRequest {
  // Native adapters translate this one service format. Prompt-only adapters
  // already receive the same fields and constraints from dailyReportModelPrompt.
  const hasTools = Boolean(input.tools?.length);
  const basePrompt = dailyReportModelPrompt();
  const guidedSystem = hasTools
    ? withDailyReadGuidance(
        [{ role: 'system', content: basePrompt }],
        input.tools!.length,
      )
        .map(m =>
          m.role !== 'tool' && typeof m.content === 'string' ? m.content : '',
        )
        .join('\n')
    : basePrompt;
  const messages: LanguageModelRequest['messages'] = [
    { role: 'system', content: guidedSystem },
    {
      role: 'user',
      content: dailyReportModelInput(input.reportContext, input.facts),
    },
  ];
  return {
    ...(input.selected?.provider.capabilities.structuredOutput
      ? { responseFormat: dailyReportResponseFormat }
      : {}),
    messages,
    tools: input.tools,
  };
}

/** The legacy and shared-graph writers receive the same stable fact ordinals. */
export function dailyReportModelInput(
  context: ReportModelContext | undefined,
  facts: readonly ReportModelFact[],
  evidenceIdsByIndex?: readonly (readonly string[])[],
) {
  return JSON.stringify({
    context,
    facts: facts.map((fact, index) => ({
      index,
      text: fact.text,
      role: fact.role ?? 'evidence',
      ...(fact.unavailableAsEvidence || fact.undeliveredDocumentEvidence
        ? { selectableAsEvidence: false }
        : {}),
      ...(evidenceIdsByIndex?.[index]?.length
        ? { evidenceIds: evidenceIdsByIndex[index] }
        : {}),
    })),
  });
}
