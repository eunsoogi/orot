import type { EvidenceReference } from '@orot/agent-runtime';
import type { HealthContextReader } from '../../healthEvidence/healthContext/reader';
import {
  healthContextRevision,
  type HealthContextScope,
} from '../../healthEvidence/healthContext/scope';
import type { EvidenceSourceReadResult } from './evidenceRegistry';

/** Reads the cited period and shows only the revision that was cited. */
export async function readVisitHealthPeriodSource(input: {
  read(): Promise<HealthContextReader | undefined>;
  scope: HealthContextScope;
  reference: EvidenceReference;
  signal: AbortSignal;
}): Promise<EvidenceSourceReadResult> {
  const { scope, reference, signal } = input;
  if (signal.aborted) return { status: 'unavailable' };
  const reader = await input.read();
  if (!reader) return { status: 'unavailable' };
  const report = await reader(scope.window, [scope.topic], signal);
  if (
    signal.aborted ||
    healthContextRevision(scope, report) !== reference.evidenceRevision
  )
    return { status: 'changed' };
  return {
    status: 'available',
    document: { sourceKind: 'health_context_period', scope, report },
  };
}
