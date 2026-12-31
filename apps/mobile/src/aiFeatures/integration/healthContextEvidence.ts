import {
  scopedHealthAliasBinding,
  retainScopedHealthAlias,
  readScopedHealthAlias,
} from './scopedHealthAliasBinding';
import { stableEvidenceReference } from './stableEvidenceReference';
import { registerPeriodCaptureReaders } from './periodCaptureReaders';
import type { EvidenceItem, EvidenceReference } from '@orot/agent-runtime';
import type { HealthContextReader } from '../../healthEvidence/healthContext/reader';
import type { ScopedHealthRun } from '../../healthEvidence/healthContext/scopedHealthRun';
import type { HealthContextReport } from '../../healthEvidence/healthContext/types';
import {
  healthContextRevision,
  type HealthContextScope,
} from '../../healthEvidence/healthContext/scope';
import type { HealthContextDetail } from '../../healthEvidence/healthContext/projection';
import {
  LocalEvidenceReferenceRegistry,
  type EvidenceSourceReadResult,
} from './evidenceRegistry';
import type { HealthNumericRequests } from '../../healthEvidence/healthContext/numericProjection';
import { fingerprint } from './evidenceUtils';
import { addReadableMaterial } from './materialValues';
import { healthContextValues } from './healthContextValues';
export {
  healthContextValues,
  healthContextContent,
} from './healthContextValues';

/** Register a typed computed source: the original period is re-read, never reconstructed from model prose. */
export function registerHealthContextEvidence(input: {
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly read: HealthContextReader;
  readonly scope: HealthContextScope;
  readonly report: HealthContextReport;
  readonly detail?: HealthContextDetail;
  readonly compactReport?: boolean;
  readonly numeric?: HealthNumericRequests;
  readonly original?: EvidenceReference;
  readonly expectedRevision?: string;
  readonly boundedPeriod?: boolean;
  readonly scopedRun?: ScopedHealthRun;
}) {
  const { scope, report } = input;
  const binding =
    !input.original && !input.expectedRevision
      ? scopedHealthAliasBinding(input.registry, report, input.scopedRun)
      : undefined;
  const revision =
    input.expectedRevision ?? healthContextRevision(scope, report);
  const id = `health-context-${fingerprint(scope)}`;
  const key = {};
  const createReaders = (read: HealthContextReader) => {
    const current = async (signal: AbortSignal) =>
      read(scope.window, [scope.topic], signal);
    const matches = (value: HealthContextReport) =>
      healthContextRevision(scope, value) === revision;
    const readSource = async (
      signal: AbortSignal,
    ): Promise<EvidenceSourceReadResult> => {
      if (signal.aborted) return { status: 'unavailable' };
      const checked = binding
        ? await readScopedHealthAlias(binding, signal, () => current(signal))
        : undefined;
      if (
        checked &&
        (checked.status !== 'current' ||
          !checked.report ||
          !checked.commitCurrent?.())
      )
        return {
          status: checked.status === 'changed' ? 'changed' : 'unavailable',
        };
      const value = checked?.report ?? (await current(signal));
      return matches(value)
        ? {
            status: 'available',
            document: {
              sourceKind: 'health_context_period',
              scope,
              report: value,
            },
          }
        : { status: 'changed' };
    };
    return {
      readSource,
      validate: async (
        signal: AbortSignal,
        context: import('./evidenceValidationContext').EvidenceValidationContext,
      ) => {
        if (binding) {
          const checked = await context.once(key, () =>
            readScopedHealthAlias(binding, signal, () => current(signal)),
          );
          if (
            checked.status !== 'current' ||
            !checked.report ||
            !checked.commitCurrent?.() ||
            !matches(checked.report)
          )
            return false;
          context.requireCurrent?.(checked.current!);
          return true;
        }
        const value = await context.once(key, () => current(signal));
        return (
          !signal.aborted &&
          value.deletionGeneration === report.deletionGeneration &&
          matches(value)
        );
      },
    };
  };
  const issuedRead = input.read;
  const originalRead: HealthContextReader = (...args) => input.read(...args);
  const readers = createReaders(originalRead);
  registerPeriodCaptureReaders(
    readers,
    input.registry,
    issuedRead,
    createReaders,
    () => input.read === issuedRead,
    originalRead,
  );
  const item = addReadableMaterial(input.registry, {
    openSaved: async signal =>
      signal.aborted
        ? { status: 'unavailable' }
        : {
            status: 'available',
            document: {
              sourceKind: 'health_context_period',
              scope,
              report: await originalRead(scope.window, [scope.topic], signal),
            },
          },
    reference: input.original ?? {
      sourceKind: 'personal_record',
      sourceId: id,
      sourceRevision: revision,
      evidenceId: id,
      evidenceRevision: revision,
      locator: { ...scope, window: { ...scope.window } },
      // An aggregate has no single event time. A period-bound run states only where it starts.
      effectiveTime: input.boundedPeriod ? scope.window.fromInclusive : null,
      reviewState: 'unknown',
    },
    content: healthContextValues(
      scope,
      report,
      input.detail,
      input.compactReport,
      input.numeric,
    ),
    ...readers,
  });
  let current = issuedHealthPromptEvidence.get(input.registry);
  if (!current) {
    current = new Map();
    issuedHealthPromptEvidence.set(input.registry, current);
  }
  current.set(stableEvidenceReference(item), item.content);
  retainScopedHealthAlias(input.registry, item, binding);
  return item;
}

/** Keep exact issued aliases and redacted content on their current registry, never in payload JSON. */
const issuedHealthPromptEvidence = new WeakMap<
  LocalEvidenceReferenceRegistry,
  Map<string, string>
>();

export function ownsCanonicalHealthPromptEvidence(
  registry: LocalEvidenceReferenceRegistry,
  item: EvidenceItem,
) {
  return (
    issuedHealthPromptEvidence
      .get(registry)
      ?.get(stableEvidenceReference(item)) === item.content
  );
}
