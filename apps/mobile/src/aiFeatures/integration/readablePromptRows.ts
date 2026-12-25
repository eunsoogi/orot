import type { EvidenceCoverage } from '@orot/agent-runtime';
import {
  readableHealthMaterial,
  readableMoment,
} from './readableHealthMaterial';

type JsonLike = Readonly<Record<string, unknown>>;

/** The time of a source as a person reads it. The reference keeps the instant. */
export const readableSourceTime = (time: string | null) =>
  time === null ? null : readableMoment(time);

/** Coverage states the bounds of a read; a model reads them as local times. */
export function readableCoverage<Row extends object>(
  coverage: readonly Row[],
): readonly Row[] {
  return coverage.map(row => {
    const { requestedTimeRange, coveredTimeRange } =
      row as Partial<EvidenceCoverage>;
    return {
      ...row,
      ...(requestedTimeRange && {
        requestedTimeRange: readableHealthMaterial({ ...requestedTimeRange }),
      }),
      ...(coveredTimeRange && {
        coveredTimeRange: readableHealthMaterial({ ...coveredTimeRange }),
      }),
    };
  });
}

/** The appointment and what the person wrote about it, for a prompt. */
export const readableVisitContext = (context: unknown): unknown =>
  context && typeof context === 'object' && !Array.isArray(context)
    ? readableHealthMaterial(context as JsonLike)
    : (context ?? null);
