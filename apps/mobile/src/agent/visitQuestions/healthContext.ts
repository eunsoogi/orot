import { measurementKindsFromReport } from '../../storage/measurementPeriodTopic';
import {
  createOverviewVisitPeriodEmptyRead,
  visitPeriodHasData,
} from './overviewVisitPeriodEmpty';
import { markVisitPeriodProjection } from './visitPeriodProjection';
import type { ResolveHealthContextWindow } from '../../healthEvidence/healthContext/availableWindow';
import type { EvidenceReference } from '@orot/agent-runtime';
import { createHealthContextTool } from '../../conversationTools/healthContextTool';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { issuedHealthReport } from '../../aiFeatures/integration/healthContextEvidence';
import { materialValues } from '../../aiFeatures/integration/materialValues';
import { completeVisitHealthContextFacts } from './healthContextFacts';
import {
  healthContextRevision,
  parseHealthContextScope,
  type HealthContextScope,
} from '../../healthEvidence/healthContext/scope';
import type { HealthContextReader } from '../../healthEvidence/healthContext/reader';
import type { HealthContextReport } from '../../healthEvidence/healthContext/types';
import type {
  VisitQuestionEvidence,
  VisitQuestionEvidenceMetadata,
} from './evidence';
import type { PeriodRead } from './citedSource';
import { visitQuestionCitationKey } from './evidence';
import type { VisitQuestionEvidenceItem } from './taskContract';

/** Adapt the shared bounded aggregation tool to visit provenance without exposing registry aliases as record IDs. */
export function createVisitHealthContext(
  read: HealthContextReader,
  metadata: Map<string, VisitQuestionEvidenceMetadata>,
  resolveWindow?: ResolveHealthContextWindow,
) {
  const registry = new LocalEvidenceReferenceRegistry();
  const admitted = new Map<
    string,
    { readonly scope: HealthContextScope; readonly report: HealthContextReport }
  >();
  const source = createHealthContextTool(
    read,
    registry,
    'visit',
    resolveWindow,
  );
  const admit = (alias: VisitQuestionEvidenceItem) => {
    const reference = registry.resolve(alias);
    const report = issuedHealthReport(registry, alias);
    const scope = reference && parseHealthContextScope(reference.locator);
    if (!reference || !scope || !report)
      throw new Error('The health period has no source.');
    // The alias step words it for the model; the originals stay typed.
    const item = { ...reference, content: materialValues(alias.content) };
    const key = visitQuestionCitationKey(item);
    admitted.set(key, { scope, report });
    metadata.set(key, visitPeriodMetadata(scope, report));
    return { item, report };
  };
  const forVisit = (dropConfirmedEmpty = false) => ({
    ...source,
    async search(request: Parameters<typeof source.search>[0]) {
      const batch = await source.search(request);
      if ('status' in batch) return batch;
      const items: VisitQuestionEvidenceItem[] = [];
      const gaps = new Set<string>();
      let truncated = false;
      for (const alias of batch.items) {
        const { item, report } = admit(alias);
        if (!dropConfirmedEmpty || visitPeriodHasData(report)) {
          markVisitPeriodProjection(item, request.input);
          items.push(item);
        } else if (report.limitations.length)
          gaps.add('overview_empty_period_unconfirmed');
        // Reader caps and unsupported categories are real coverage gaps. Unknown future
        // diagnostics must not silently become user-facing claims about missing records.
        for (const limitation of report.limitations) {
          if (
            limitation === 'quantity_sensor_series_limit_reached' ||
            limitation === 'medication_catalog_limit_reached'
          ) {
            gaps.add(limitation);
            truncated = true;
          } else if (
            limitation === 'unsupported_sleep_categories_excluded_from_duration'
          )
            gaps.add(limitation);
        }
      }
      return {
        ...batch,
        items,
        coverage: batch.coverage.map(value => ({
          ...value,
          searchedSourceIds: items.map(item => item.sourceId),
          ...(dropConfirmedEmpty ? { returnedCount: items.length } : {}),
          gaps: [...new Set([...value.gaps, ...gaps])],
          truncated: value.truncated || truncated,
        })),
      };
    },
  });
  const tool = forVisit();
  return {
    tool,
    visitTools: {
      healthContextTool: tool,
      overviewHealthContextTool: forVisit(true),
      readOverviewEmptyPeriod: createOverviewVisitPeriodEmptyRead(read),
    },
    /** All facts of a period that the model read in a shorter form. */
    complete(item: VisitQuestionEvidenceItem): VisitQuestionEvidenceItem {
      const period = admitted.get(visitQuestionCitationKey(item));
      return period
        ? {
            ...item,
            content: completeVisitHealthContextFacts(
              period.scope,
              period.report,
            ),
          }
        : item;
    },
    /** The cited period for a save. Its dates, revision and version stay as
     * generated; what it holds now also counts as text of the source. */
    async loadCited(
      reference: VisitQuestionEvidenceItem,
      asRead?: PeriodRead,
    ): Promise<VisitQuestionEvidence> {
      const scope = parseHealthContextScope(reference.locator);
      if (!scope || reference.sourceRevision !== reference.evidenceRevision)
        throw new Error('The cited health period is invalid.');
      const report = await read(scope.window, [scope.topic]);
      return {
        item: reference,
        metadata: {
          ...visitPeriodMetadata(scope, report, reference, asRead),
          shownContents: [completeVisitHealthContextFacts(scope, report)],
        },
      };
    },
  };
}

function visitPeriodMetadata(
  scope: HealthContextScope,
  report: HealthContextReport,
  cited?: EvidenceReference,
  asRead: PeriodRead = { deletionGeneration: 0 },
): VisitQuestionEvidenceMetadata {
  const now = healthContextRevision(scope, report);
  // Which records are gone since is asked from the count at that read. Without
  // it, every known deletion in the period counts.
  const { deletionGeneration, measurementKinds } =
    cited && cited.evidenceRevision !== now
      ? asRead
      : {
          deletionGeneration: report.deletionGeneration,
          measurementKinds: measurementKindsFromReport(scope, report),
        };
  return {
    sourceRecordIds: [],
    sourceRecordRevisions: [],
    sourceDates: [],
    healthContextSource: {
      scope,
      revision: cited?.evidenceRevision ?? now,
      deletionGeneration,
      ...(measurementKinds !== undefined ? { measurementKinds } : {}),
    },
  };
}
