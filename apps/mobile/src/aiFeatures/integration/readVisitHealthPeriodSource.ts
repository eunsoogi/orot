import type { EvidenceReference } from '@orot/agent-runtime';
import type { HealthContextReader } from '../../healthEvidence/healthContext/reader';
import {
  healthContextRevision,
  type HealthContextScope,
} from '../../healthEvidence/healthContext/scope';
import type { EvidenceSourceReadResult } from './evidenceRegistry';
import {
  readScopedHealthAlias,
  type ScopedHealthAliasBinding,
} from './scopedHealthAliasBinding';

/** Active capture consumes the original scoped proof. The explicit saved
 * source opener has no binding/validator and reads only the shown revision. */
export async function readVisitHealthPeriodSource(input: {
  read(): Promise<HealthContextReader | undefined>;
  scope: HealthContextScope;
  reference: EvidenceReference;
  signal: AbortSignal;
  binding?: ScopedHealthAliasBinding;
  validate?(signal: AbortSignal): Promise<boolean>;
}): Promise<EvidenceSourceReadResult> {
  const { scope, reference, signal, binding } = input;
  if (signal.aborted) return { status: 'unavailable' };
  const reader = await input.read();
  if (!reader) return { status: 'unavailable' };
  const read = () => reader(scope.window, [scope.topic], signal);
  const checked = binding
    ? await readScopedHealthAlias(binding, signal, read)
    : undefined;
  if (
    checked &&
    (checked.status !== 'current' ||
      !checked.report ||
      !checked.commitCurrent?.())
  )
    return {
      status:
        checked.status === 'changed' || checked.status === 'cancelled'
          ? 'changed'
          : 'unavailable',
    };
  const report = checked?.report ?? (await read());
  if (
    signal.aborted ||
    healthContextRevision(scope, report) !== reference.evidenceRevision ||
    (input.validate && !(await input.validate(signal)))
  )
    return { status: 'changed' };
  return {
    status: 'available',
    document: { sourceKind: 'health_context_period', scope, report },
  };
}
