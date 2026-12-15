import { HealthObservationSchema } from '@orot/domain';
export const fromInclusive = '2035-01-01T09:00:00Z';
export const toExclusive = '2035-01-01T10:00:00Z';
export const window = { fromInclusive, toExclusive };
export const kind = 'health_observation' as const;

/** Parent IDs are synthetic. Ordinary/manual and Apple namespaces must remain distinct. */
export function observation(
  id: string,
  concept: string,
  amount: number,
  at = fromInclusive,
  imported = true,
) {
  return HealthObservationSchema.parse({
    id,
    effectiveAt: at,
    recordedAt: at,
    ingestedAt: toExclusive,
    provenance: {
      origin: imported ? 'imported' : 'user_reported',
      sourceRecordIds: [id.split(':').at(-1)],
      ...(imported ? { source: { system: 'healthkit' } } : {}),
    },
    reviewState: { status: 'unreviewed' },
    observationKind: 'measurement',
    concept,
    value: { kind: 'quantity', amount, unit: 'count/min' },
  });
}
