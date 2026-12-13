import { TimestampSchema } from '@orot/domain';
import { formatDateTime } from '../i18n';

/** The same committed instant and device-local formatting in a launcher and its reader. */
export function generatedMaterialDate(
  instant: string | undefined,
): string | undefined {
  const parsed = TimestampSchema.safeParse(instant);
  if (!parsed.success) return undefined;
  const date = new Date(parsed.data);
  return Number.isFinite(date.getTime()) ? formatDateTime(date) : undefined;
}
