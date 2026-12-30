import { measurementKindsFromReport } from '../../storage/measurementPeriodTopic';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { HealthContextReader } from '../../healthEvidence/healthContext/reader';
import {
  parseHealthContextScope,
  healthContextRevision,
} from '../../healthEvidence/healthContext/scope';
import {
  readScopedHealthAlias,
  type ScopedHealthAliasBinding,
} from '../../aiFeatures/integration/scopedHealthAliasBinding';
import { bindScopedVisitHealthItem } from '../../aiFeatures/integration/scopedVisitHealthItem';
import type { ScopedVisitHealthSources } from './scopedVisitHealthSources';
import { visitPeriodHasData } from './overviewVisitPeriodEmptyProof';
import {
  visitQuestionCitationKey,
  type VisitQuestionEvidenceMetadata,
} from './evidence';

export function createVisitHealthContextCapture(
  read: HealthContextReader,
  metadata: Map<string, VisitQuestionEvidenceMetadata>,
  scopedSources: ScopedVisitHealthSources,
) {
  const capture = async (
    reference: EvidenceReference,
    content: string,
    signal?: AbortSignal,
    binding?: ScopedHealthAliasBinding,
  ) => {
    const scope = parseHealthContextScope(reference.locator);
    if (!scope || reference.sourceKind !== 'personal_record') return undefined;
    const current = () => read(scope.window, [scope.topic], signal);
    const checked = binding
      ? await readScopedHealthAlias(
          binding,
          signal ?? binding.run.signal,
          current,
        )
      : undefined;
    if (
      checked &&
      (checked.status !== 'current' ||
        !checked.report ||
        !checked.commitCurrent?.())
    )
      return undefined;
    const report = checked?.report ?? (await current());
    if (signal?.aborted) return undefined;
    if (
      healthContextRevision(scope, report) !== reference.evidenceRevision ||
      reference.sourceRevision !== reference.evidenceRevision
    )
      return undefined;
    const item = { ...reference, content };
    bindScopedVisitHealthItem(item, binding);
    const measurementKinds = measurementKindsFromReport(scope, report);
    const healthContextSource = {
      scope,
      revision: reference.evidenceRevision,
      deletionGeneration: report.deletionGeneration,
      ...(measurementKinds !== undefined ? { measurementKinds } : {}),
    };
    scopedSources.capture(healthContextSource, reference, binding);
    metadata.set(visitQuestionCitationKey(item), {
      sourceRecordIds: [],
      sourceRecordRevisions: [],
      sourceDates: [],
      healthContextSource,
    });
    return {
      item,
      limitations: report.limitations,
      hasData: visitPeriodHasData(report),
    };
  };
  return capture;
}
