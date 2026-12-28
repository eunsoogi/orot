import { z } from 'zod';

/** Bounded provider response; source membership is validated against the exact request. */
export const DailyReportModelResponseSchema = z.strictObject({
  indexes: z.array(z.number().int().nonnegative()).min(1).max(8),
});
