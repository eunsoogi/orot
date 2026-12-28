import { z } from 'zod';
import { compareTimestamps, TimestampSchema } from './common';

/** Fixed period provenance survives record backup without retaining every contributing health sample. */
export const VisitQuestionHealthContextSourceSchema = z
  .strictObject({
    scope: z.strictObject({
      kind: z.literal('health_context_period'),
      version: z.literal(1),
      topic: z.enum(['medications', 'measurements', 'activity', 'sleep', 'symptoms']),
      window: z
        .strictObject({
          fromInclusive: TimestampSchema,
          toExclusive: TimestampSchema,
          // Preserve the resolver's ingestion fence through backup and source revalidation.
          dataAvailableThrough: TimestampSchema.optional(),
          timeZone: z
            .string()
            .min(1)
            .refine((value) => {
              try {
                // Resolve through Intl's host timezone database while retaining its canonical validation.
                return Boolean(
                  new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone,
                );
              } catch {
                return false;
              }
            }, 'An IANA time zone is required.'),
        })
        .refine(
          (window) =>
            compareTimestamps(window.fromInclusive, window.toExclusive) < 0 &&
            (window.dataAvailableThrough === undefined ||
              compareTimestamps(window.dataAvailableThrough, window.toExclusive) >= 0),
          'A health period must advance and its availability cutoff must cover its end.',
        ),
    }),
    revision: z.string().min(1),
    deletionGeneration: z.number().int().nonnegative().safe(),
    /** Distinct normalized measurement concepts present in the cited report;
     * absent on legacy rows and non-measurement topics. Kept exactly as captured,
     * because the invalidation triggers compare these names in SQL. */
    measurementKinds: z.array(z.string().min(1)).readonly().optional(),
  })
  .refine(
    (source) => source.measurementKinds === undefined || source.scope.topic === 'measurements',
    'Measurement kinds apply only to measurement period sources.',
  );

export type VisitQuestionHealthContextSource = z.infer<
  typeof VisitQuestionHealthContextSourceSchema
>;
