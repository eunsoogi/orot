import { stableEvidenceReference } from './stableEvidenceReference';
import type { EvidenceItem, EvidenceReference } from '@orot/agent-runtime';
import type { HealthContextReader } from '../../healthEvidence/healthContext/reader';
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
import { retainedPeriod, type RetainedMaterial } from './retainedMaterial';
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
  /** What the saved answer already keeps of this period. */
  readonly retained?: RetainedMaterial;
}) {
  const { scope, report } = input;
  const revision =
    input.expectedRevision ?? healthContextRevision(scope, report);
  const id = `health-context-${fingerprint(scope)}`;
  const current = (signal: AbortSignal) =>
    input.read(scope.window, [scope.topic], signal);
  const matches = (value: HealthContextReport) =>
    healthContextRevision(scope, value) === revision;
  const item = addReadableMaterial(input.registry, {
    openSaved: async signal =>
      signal.aborted
        ? { status: 'unavailable' }
        : {
            status: 'available',
            document: {
              sourceKind: 'health_context_period',
              scope,
              report: await current(signal),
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
    retained: input.retained ?? retainedPeriod(scope, report),
    async readSource(signal): Promise<EvidenceSourceReadResult> {
      if (signal.aborted) return { status: 'unavailable' };
      const value = await current(signal);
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
    },
    async validate(signal) {
      const value = await current(signal);
      return (
        !signal.aborted &&
        value.deletionGeneration === report.deletionGeneration &&
        matches(value)
      );
    },
  });
  let issued = issuedHealthPromptEvidence.get(input.registry);
  if (!issued) {
    issued = new Map();
    issuedHealthPromptEvidence.set(input.registry, issued);
  }
  issued.set(stableEvidenceReference(item), { content: item.content, report });
  return item;
}

/** Keep exact issued aliases, their redacted content and the report behind it on their current registry, never in payload JSON. */
const issuedHealthPromptEvidence = new WeakMap<
  LocalEvidenceReferenceRegistry,
  Map<string, { content: string; report: HealthContextReport }>
>();

export function ownsCanonicalHealthPromptEvidence(
  registry: LocalEvidenceReferenceRegistry,
  item: EvidenceItem,
) {
  return (
    issuedHealthPromptEvidence.get(registry)?.get(stableEvidenceReference(item))
      ?.content === item.content
  );
}

/** The report that this period evidence was made from. */
export const issuedHealthReport = (
  registry: LocalEvidenceReferenceRegistry,
  item: EvidenceReference,
) =>
  issuedHealthPromptEvidence.get(registry)?.get(stableEvidenceReference(item))
    ?.report;
