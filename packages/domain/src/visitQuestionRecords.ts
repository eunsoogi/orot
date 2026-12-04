import { z } from 'zod';
import { RecordIdSchema, RecordMetadataSchema } from './common';
import { RecapQuestionResultSchema, RecapResultSchema } from './recap';
import { VisitQuestionSchema } from './visitQuestions';

const AutomaticVisitQuestionSourceSchema = RecapResultSchema.omit({
  preparedQuestions: true,
  questions: true,
}).extend({ result: RecapQuestionResultSchema, questionRevision: RecordIdSchema });

/** Official records are distinct from preparation candidates; AI origin survives later user edits. */
export const VisitQuestionRecordSchema = RecordMetadataSchema.safeExtend({
  appointmentId: RecordIdSchema,
  questionId: RecordIdSchema,
  questionText: z.string().trim(),
  // A retained authored answer carries no restorable content from a deleted question.
  sourceDeleted: z.literal(true).optional(),
  questionRevision: RecordIdSchema,
  // Keep the original typed evidence even if the prepared question is later amended.
  questionSources: z
    .array(
      z.object({
        healthContextSources: VisitQuestionSchema.shape.healthContextSources,
        generatedArtifactSources: VisitQuestionSchema.shape.generatedArtifactSources,
      }),
    )
    .optional(),
  revision: z.number().int().positive(),
  sourceMethod: z.enum(['manual_confirmed', 'ai_generated']),
  editOrigin: z.enum(['manual_confirmation', 'ai_analysis', 'user_edit']),
  // A missing clinician answer stays null; corrections never replace the original AI quotations.
  answer: z.string().trim().min(1).max(16000).nullable(),
  automaticSource: AutomaticVisitQuestionSourceSchema.optional(),
  analysisKey: z.string().min(1).optional(),
}).superRefine((record, context) => {
  if (record.sourceDeleted) {
    // The retained authored answer cannot carry any restorable source content.
    if (
      record.editOrigin === 'ai_analysis' ||
      record.questionText !== '' ||
      record.questionSources !== undefined ||
      record.automaticSource !== undefined ||
      record.analysisKey !== undefined ||
      record.provenance.origin !== 'user_reported' ||
      record.provenance.sourceRecordIds.length !== 0 ||
      record.provenance.source !== undefined
    )
      context.addIssue({
        code: 'custom',
        message: 'A deleted source can retain only the authored official answer.',
      });
    return;
  }
  if (!record.questionText)
    context.addIssue({
      code: 'custom',
      path: ['questionText'],
      message: 'An available question requires its saved text.',
    });
  const automatic = record.sourceMethod === 'ai_generated';
  if (
    automatic !== Boolean(record.automaticSource) ||
    automatic !== Boolean(record.analysisKey) ||
    (automatic &&
      (record.provenance.origin !== 'derived' || record.editOrigin === 'manual_confirmation')) ||
    (!automatic &&
      (record.provenance.origin !== 'user_reported' || record.editOrigin === 'ai_analysis')) ||
    record.automaticSource?.appointmentId !== (automatic ? record.appointmentId : undefined) ||
    (automatic && record.automaticSource?.result.questionId !== record.questionId) ||
    (automatic && record.automaticSource?.questionRevision !== record.questionRevision) ||
    (automatic && record.reviewState.status === 'reviewed')
  )
    context.addIssue({
      code: 'custom',
      message: 'Official record origin and AI source must agree.',
    });
});

export type VisitQuestionRecord = z.infer<typeof VisitQuestionRecordSchema>;
