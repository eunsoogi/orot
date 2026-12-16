import { recapModelJsonSchema, recapReferenceJsonSchema } from '@orot/domain';
import type { RecapInput, RecapQuestionResult } from '@orot/domain';
import type { JsonObject, LanguageModelProvider, LanguageModelRequest } from '@orot/model-runtime';
import type { MultiAgentExecutionIdentity } from '../multiAgent/contracts';
import type { recapChunks } from './chunks';
import type { RecapUnit } from './units';
import { instructions, referenceInstructions } from './instructions';

/** The model request for one recap chunk, before any tool is offered. The
 * references mode sends opaque speech and question refs instead of IDs. */
export function recapChunkRequest(input: {
  readonly input: RecapInput;
  readonly provider: LanguageModelProvider;
  readonly execution: MultiAgentExecutionIdentity;
  readonly evidenceMode?: 'references';
  readonly chunkIndex: number;
  readonly chunk: ReturnType<typeof recapChunks>[number];
  readonly unitChunk: RecapUnit[];
  readonly allUnits: readonly RecapUnit[];
  readonly requestRef: string;
  readonly questions: readonly RecapQuestionResult[];
}): LanguageModelRequest {
  const { provider, execution, chunkIndex, chunk, unitChunk, allUnits, requestRef, questions } =
    input;
  const references = input.evidenceMode === 'references';
  const schema = references ? recapReferenceJsonSchema : recapModelJsonSchema;
  return {
    // Providers that do not expose this control retain their own output limit.
    ...(execution.budget.executionLimits !== 'unbounded' &&
    provider.capabilities.requestControls?.includes('maxOutputTokens')
      ? { maxOutputTokens: execution.budget.maxOutputTokens }
      : {}),
    messages: [
      {
        role: 'system',
        content: references ? referenceInstructions : instructions,
      },
      {
        role: 'user',
        content: JSON.stringify({
          ...(references
            ? {
                requestRef,
                questions: input.input.questions.map((question, index) => ({
                  preparedQuestionRef: `q${index}`,
                  questionText: question.questionText,
                })),
              }
            : {
                recordingSourceId: input.input.recordingSourceId,
                appointmentId: input.input.appointmentId,
                chunkIndex,
                questions: input.input.questions,
              }),
          transcript: references
            ? unitChunk.map(({ ref, text }) => ({ speechRef: ref, text }))
            : chunk,
          priorQuestionEvidence: questions.map((question) => ({
            ...(references
              ? {
                  preparedQuestionRef: `q${input.input.questions.findIndex((item) => item.id === question.questionId)}`,
                }
              : { questionId: question.questionId }),
            evidence: references
              ? allUnits
                  .filter((unit) =>
                    question.questionEvidence.some(
                      (item) =>
                        item.segmentId === unit.segmentId &&
                        item.revision === unit.revision &&
                        item.startOffset === unit.startOffset &&
                        item.endOffset === unit.endOffset &&
                        item.quote === unit.text,
                    ),
                  )
                  .map(({ ref, text }) => ({ speechRef: ref, text }))
              : question.questionEvidence,
          })),
          // JSON prompting remains actual selected-model inference when native guided output is unavailable.
          ...(!provider.capabilities.structuredOutput ? { outputSchema: schema } : {}),
        }),
      },
    ],
    ...(provider.capabilities.structuredOutput
      ? {
          responseFormat: {
            name: 'transcript_recap',
            schema: schema as JsonObject,
          },
        }
      : {}),
  };
}
