import { z } from 'zod';
import { RecordIdSchema, TimestampSchema } from './common';

/**
 * A Conversation photo observation or a recorded meal cited by a saved visit
 * question. The label carries the attachment date or meal time and slot so a
 * saved question keeps a readable citation after the source is deleted. An
 * attachment date never establishes an exam date. Only the photo kind keeps
 * the short observation that the model saw; no image or path is stored.
 */
export const VisitQuestionConversationSourceSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('conversation_photo'),
    id: RecordIdSchema.max(64),
    revision: z.string().min(1).max(128),
    occurredAt: TimestampSchema,
    label: z.string().trim().min(1).max(80),
    observation: z.string().trim().min(1).max(480),
  }),
  z.strictObject({
    kind: z.literal('meal_record'),
    id: RecordIdSchema.max(200),
    revision: z.string().min(1).max(128),
    occurredAt: TimestampSchema,
    label: z.string().trim().min(1).max(80),
  }),
]);

export type VisitQuestionConversationSource = z.infer<typeof VisitQuestionConversationSourceSchema>;
