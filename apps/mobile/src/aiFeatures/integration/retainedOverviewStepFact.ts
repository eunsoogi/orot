/** A protected Conversation decoder may admit this exact new source version.
 * No count, tracker label, sensor identifier or report body is persisted here.
 * Older retained health-context sources never become selected widget sources. */
export type RetainedOverviewStepFact = Readonly<{
  kind: 'overview_steps';
  version: 1;
  asOf: string;
  revision: string;
}>;

export function decodeRetainedOverviewStepFact(
  value: unknown,
): RetainedOverviewStepFact | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const v = value as Record<string, unknown>;
  if (
    v.kind !== 'overview_steps' ||
    v.version !== 1 ||
    Object.keys(v).length !== 4 ||
    typeof v.asOf !== 'string' ||
    !/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$/.test(
      v.asOf,
    ) ||
    typeof v.revision !== 'string' ||
    !/^sha256:[0-9a-f]{64}$/.test(v.revision)
  )
    return;
  const date = new Date(v.asOf);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== v.asOf) return;
  return Object.freeze({
    kind: 'overview_steps',
    version: 1,
    asOf: v.asOf,
    revision: v.revision,
  });
}
