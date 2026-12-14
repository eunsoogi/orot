import type {
  LanguageModelRequest,
  StructuredOutputFormat,
} from '@orot/model-runtime';
import { dailyReportModelPrompt } from './dailyReportModelPrompt';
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
// Exact source membership, uniqueness and interpretation policy stay in the validator.
const dailyReportResponseFormat: StructuredOutputFormat = {
  name: 'DailyReportResult',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['indexes'],
    properties: {
      indexes,
      analysis: {
        type: 'array',
        maxItems: 4,
        items: {
          anyOf: [
            {
              type: 'object',
              additionalProperties: false,
              required: ['kind', 'text', 'evidenceIndexes'],
              properties: {
                kind: { type: 'string', enum: ['interpretation'] },
                text: { type: 'string' },
                evidenceIndexes: indexes,
              },
            },
            {
              type: 'object',
              additionalProperties: false,
              required: ['kind', 'guidanceIndex', 'evidenceIndexes'],
              properties: {
                kind: { type: 'string', enum: ['action'] },
                guidanceIndex: nonnegative,
                evidenceIndexes: indexes,
              },
            },
          ],
        },
      },
    },
  },
};

/** Freeze the exact fact order and role that are approved and sent to the selected model. */
export function buildDailyReportModelRequest(
  input: {
    readonly allowAnalysis?: boolean;
    readonly selected?: {
      readonly provider: {
        readonly capabilities: { readonly structuredOutput: boolean };
      };
    };
    readonly reportContext?: ReportModelContext;
    readonly facts: readonly ReportModelFact[];
  },
  offersLocalReads = false,
): LanguageModelRequest {
  // Native adapters translate this one service format. Prompt-only adapters
  // already receive the same fields and constraints from dailyReportModelPrompt.
  return {
    ...(input.selected?.provider.capabilities.structuredOutput
      ? { responseFormat: dailyReportResponseFormat }
      : {}),
    messages: [
      {
        role: 'system',
        content: dailyReportModelPrompt(
          input.allowAnalysis !== false,
          offersLocalReads,
          input.facts.findIndex(
            fact => (fact.role ?? 'evidence') === 'evidence',
          ),
        ),
      },
      {
        role: 'user',
        content: JSON.stringify({
          context: input.reportContext,
          facts: input.facts.map((fact, index) => ({
            index,
            text: fact.text,
            role: fact.role ?? 'evidence',
          })),
        }),
      },
    ],
  };
}
