import { measurementKindsFromReport } from '../../storage/measurementPeriodTopic';
import { createVisitHealthContextCapture } from './visitHealthContextCapture';
import { ScopedVisitHealthSources } from './scopedVisitHealthSources';
import {
  beginScopedHealthRun,
  disposeScopedHealthRun,
} from '../../aiFeatures/integration/scopedHealthRunRegistry';
import { scopedHealthProofForAlias } from '../../aiFeatures/integration/scopedHealthAliasBinding';
import { createOverviewVisitPeriodEmptyProof } from './overviewVisitPeriodEmptyProof';
import { markVisitPeriodProjection } from './visitPeriodProjection';
import type { ResolveHealthContextWindow } from '../../healthEvidence/healthContext/availableWindow';
import { providerDiagnostic } from '../../providers/diagnostics';
import { projectScopedVisitHealthItem } from '../../aiFeatures/integration/scopedVisitHealthItem';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { VisitQuestionHealthContextSource } from '@orot/domain';
import { createHealthContextTool } from '../../conversationTools/healthContextTool';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { registerHealthContextEvidence } from '../../aiFeatures/integration/healthContextEvidence';
import { materialValues } from '../../aiFeatures/integration/materialValues';
import type { CitedSource } from './citedMemory';
import { currentCitedPeriod } from './citedPeriod';
import { completeVisitHealthContextFacts } from './healthContextFacts';
import {
  healthContextRevision,
  parseHealthContextScope,
} from '../../healthEvidence/healthContext/scope';
import type { HealthContextReader } from '../../healthEvidence/healthContext/reader';
import type { VisitQuestionEvidenceMetadata } from './evidence';
import { visitQuestionCitationKey } from './evidence';
import type { VisitQuestionEvidenceItem } from './taskContract';

/** Adapt the shared bounded aggregation tool to visit provenance without exposing registry aliases as record IDs. */
export function createVisitHealthContext(
  read: HealthContextReader,
  metadata: Map<string, VisitQuestionEvidenceMetadata>,
  resolveWindow?: ResolveHealthContextWindow,
  runSignal?: AbortSignal,
) {
  const registry = new LocalEvidenceReferenceRegistry();
  const run = runSignal ? beginScopedHealthRun(registry, runSignal) : undefined;
  const scopedSources = new ScopedVisitHealthSources();
  const source = createHealthContextTool(
    read,
    registry,
    'visit',
    false,
    resolveWindow,
  );
  const capture = createVisitHealthContextCapture(
    read,
    metadata,
    scopedSources,
  );
  const forVisit = (dropConfirmedEmpty = false) => ({
    ...source,
    async search(request: Parameters<typeof source.search>[0]) {
      const batch = await source.search(request);
      if ('status' in batch) return batch;
      const items: VisitQuestionEvidenceItem[] = [];
      const gaps = new Set<string>();
      let truncated = false;
      for (const item of batch.items) {
        if (request.signal.aborted)
          throw new Error('The health period read was cancelled.');
        const original = registry.resolve(item);
        const current =
          original &&
          // The alias step words it for the model; the originals stay typed.
          (await capture(
            original,
            materialValues(item.content),
            request.signal,
            scopedHealthProofForAlias(registry, item),
          ));
        if (!current)
          throw new Error('The health period changed during retrieval.');
        if (!dropConfirmedEmpty || current.hasData) {
          markVisitPeriodProjection(current.item, request.input);
          items.push(current.item);
        } else if (current.limitations.length)
          gaps.add('overview_empty_period_unconfirmed');
        // Reader caps and unsupported categories are real coverage gaps. Unknown future
        // diagnostics must not silently become user-facing claims about missing records.
        for (const limitation of current.limitations) {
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
      ...(run ? { scopedHealthRun: run } : {}),
      healthContextTool: tool,
      overviewHealthContextTool: forVisit(true),
      captureOverviewEmptyPeriod: createOverviewVisitPeriodEmptyProof(
        read,
        run,
      ),
      disposeHealthContextProof: () =>
        runSignal
          ? disposeScopedHealthRun(registry, runSignal)
          : Promise.resolve(),
    },
    async reload(reference: EvidenceReference) {
      const scope = parseHealthContextScope(reference.locator);
      if (!scope) return undefined;
      const captured = scopedSources.captured(
        metadata.get(visitQuestionCitationKey({ ...reference, content: '' }))
          ?.healthContextSource,
      );
      if (captured) {
        if (!scopedSources.matches(captured, reference)) return undefined;
        const checked = await scopedSources.read(captured, () =>
          read(scope.window, [scope.topic], runSignal),
        );
        if (
          checked.status !== 'current' ||
          !checked.report ||
          !checked.commitCurrent?.() ||
          healthContextRevision(scope, checked.report) !==
            reference.evidenceRevision
        )
          return undefined;
        return projectScopedVisitHealthItem(
          reference,
          {
            ...reference,
            content: completeVisitHealthContextFacts(scope, checked.report),
          },
          captured.binding,
        );
      }
      const report = await read(scope.window, [scope.topic]);
      if (healthContextRevision(scope, report) !== reference.evidenceRevision)
        return undefined;
      const registered = registerHealthContextEvidence({
        registry,
        read,
        scope,
        report,
        expectedRevision: reference.evidenceRevision,
      });
      const original = registry.resolve(registered);
      if (
        !original ||
        visitQuestionCitationKey({ ...original, content: '' }) !==
          visitQuestionCitationKey({ ...reference, content: '' })
      )
        return undefined;
      return (
        await capture(original, completeVisitHealthContextFacts(scope, report))
      )?.item;
    },
    /** The cited period for a save: its own dates, revision and version stay as
     * generated, and its content is what the same period holds now. */
    async reloadCited(reference: EvidenceReference): Promise<CitedSource> {
      const scope = parseHealthContextScope(reference.locator);
      if (!scope || reference.sourceRevision !== reference.evidenceRevision)
        return { refused: 'evidence_changed' };
      const report = await read(scope.window, [scope.topic]);
      const current = currentCitedPeriod(
        scope,
        reference.evidenceRevision,
        report,
      );
      if ('refused' in current) return current;
      const measurementKinds = measurementKindsFromReport(scope, report);
      return {
        item: { ...reference, content: current.content },
        metadata: {
          sourceRecordIds: [],
          sourceRecordRevisions: [],
          sourceDates: [],
          healthContextSource: {
            scope,
            revision: reference.evidenceRevision,
            deletionGeneration: report.deletionGeneration,
            ...(measurementKinds !== undefined ? { measurementKinds } : {}),
          },
        },
      };
    },
    async validate(
      sourceValue: VisitQuestionHealthContextSource,
      requireCurrent?: (check: () => boolean) => void,
    ) {
      const captured = scopedSources.captured(sourceValue);
      if (captured) {
        const checked = await scopedSources.read(captured, () =>
          read(sourceValue.scope.window, [sourceValue.scope.topic], runSignal),
        );
        if (
          checked.status !== 'current' ||
          !checked.report ||
          !checked.commitCurrent?.() ||
          healthContextRevision(sourceValue.scope, checked.report) !==
            sourceValue.revision
        )
          return false;
        requireCurrent?.(checked.current!);
        return true;
      }
      const report = await read(
        sourceValue.scope.window,
        [sourceValue.scope.topic],
        undefined,
        (phase, status) => {
          try {
            // Revalidation needs the same fixed boundaries as retrieval; no period values leave this callback.
            providerDiagnostic('visit', 'data', `context_${phase}_${status}`);
          } catch {
            // An unavailable optional bridge cannot change source validity.
          }
        },
      );
      return (
        report.deletionGeneration === sourceValue.deletionGeneration &&
        healthContextRevision(sourceValue.scope, report) ===
          sourceValue.revision
      );
    },
  };
}
