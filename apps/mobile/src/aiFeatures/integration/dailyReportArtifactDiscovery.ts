import { registerReportCalendarCitation } from './dailyReportCalendarCitation';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { SqlDatabase } from '@orot/storage';
import { compareTimestamps, DailyReportContextSchema } from '@orot/domain';
import { createDailyReportStorage } from '../../storage/dailyReportStorage';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { dailyMealNutritionDisplayOnly } from './dailyReportMealNutrition';
import { dailyReportArtifactTitle } from './savedSummaryMetadata';
import { fingerprint, stableJson } from './evidenceUtils';
import { openSavedRecordSource } from './openSavedRecordSource';
import { readRetainedRecordSource } from './readRetainedRecordSource';
import { restoreRetainedSources } from './restoreRetainedSources';
import { referenceOnly } from '../../diseaseHypotheses/resultValidation';
import type { SavedRecordSummarySource } from '../../diseaseHypotheses/savedSummaries';

function savedRecordLinks(
  sources: readonly SavedRecordSummarySource[],
  {
    registry,
    data,
  }: { registry: LocalEvidenceReferenceRegistry; data: AiFeatureLocalData },
) {
  return new Map(
    sources.map(source => {
      const readSource = (signal: AbortSignal) =>
        readRetainedRecordSource(source, data, signal, false);
      const link = registry.add({
        reference: source.reference,
        content: '',
        readSource,
        validate: async signal =>
          (await readSource(signal)).status === 'available',
        openSaved: signal => openSavedRecordSource(source, data, signal),
      });
      return [stableJson(source.reference), referenceOnly(link)];
    }),
  );
}

/** Read only the active, current revision; old runs never become search results. */
export async function readDailyReportArtifact(input: {
  database: SqlDatabase;
  data: AiFeatureLocalData;
  registry: LocalEvidenceReferenceRegistry;
  id: string;
  signal?: AbortSignal;
  mode?: 'saved-source';
}) {
  if (input.signal?.aborted) return null;
  const row = (
    await input.database.execute(
      'SELECT r.result_json FROM symptom_summary_runs r JOIN daily_report_heads h ON h.active_run_id = r.id AND h.deleted = 0 WHERE r.id = ?',
      [input.id],
    )
  ).rows[0];
  if (typeof row?.result_json !== 'string') return null;
  let context: unknown;
  try {
    context = JSON.parse(row.result_json).context;
  } catch {
    return null;
  }
  const parsed = DailyReportContextSchema.safeParse(context);
  if (!parsed.success) return null;
  const store = createDailyReportStorage(input.database);
  const saved = await store.lookup(
    parsed.data.identity,
    input.signal,
    input.mode,
  );
  if (saved.status !== 'saved' || saved.runId !== input.id) return null;
  const sources: SavedRecordSummarySource[] = saved.lineage.map(item => ({
    reference: {
      sourceKind:
        item.kind === 'reviewed_memory' ? 'reviewed_memory' : 'personal_record',
      sourceId: item.localId,
      evidenceId: item.localId,
      sourceRevision: item.revision,
      evidenceRevision: item.revision,
      locator: {
        kind: 'daily_report_source',
        source: item.source,
        recordId: item.recordId,
      },
      effectiveTime: null,
      reviewState: 'unreviewed',
    },
    records: [{ kind: item.kind, id: item.localId, revision: item.revision }],
  }));
  // A report that outlived a cited record is only read for a tapped link: each
  // link opens its record as it is now, and only a removed one is missing.
  const restored = saved.recordRemoved
    ? { mapping: savedRecordLinks(sources, input), sourceChanged: false }
    : await restoreRetainedSources(sources, input.registry, input.data);
  if (restored.sourceChanged || input.signal?.aborted) return null;
  const bySource = new Map(
    saved.lineage.map((item, index) => [
      stableJson([item.source, item.recordId]),
      restored.mapping.get(stableJson(sources[index]!.reference))!,
    ]),
  );
  const claims = [
    ...saved.report.observations,
    ...saved.report.supportedContext,
  ];
  const revision = fingerprint({
    runId: saved.runId,
    revision: saved.revision,
    context: saved.context,
    report: saved.report,
    lineage: saved.lineage,
  });
  if (saved.context.systemCalendar) {
    const reference = registerReportCalendarCitation(
      saved,
      revision,
      input.registry,
      signal => store.lookup(parsed.data.identity, signal),
      signal => store.lookup(parsed.data.identity, signal, 'saved-source'),
    );
    bySource.set(
      stableJson(['system_calendar', saved.context.systemCalendar.recordId]),
      reference,
    );
  }
  const references = [
    ...new Map(
      [...bySource.values()].map(ref => [stableJson(ref), ref]),
    ).values(),
  ];
  const latest = await store.lookup(
    parsed.data.identity,
    input.signal,
    input.mode,
  );
  if (
    latest.status !== 'saved' ||
    latest.runId !== saved.runId ||
    latest.revision !== saved.revision ||
    input.signal?.aborted
  )
    return null;
  return {
    metadata: {
      type: 'daily_report' as const,
      id: saved.runId,
      identity: saved.context.identity,
      dailyRevision: saved.revision,
      originFeature: 'daily_report',
      originSession: null,
      createdAt: saved.report.generatedAt,
      eventTime: saved.context.interval.fromInclusive,
      revision,
      providerId: saved.context.provider.providerId,
      modelId: saved.context.provider.modelId,
      completion: 'complete' as const,
      review: 'unreviewed' as const,
      inputLineage: 'complete' as const,
    },
    content: {
      hypotheses: [
        {
          title: dailyReportArtifactTitle(saved.context.identity),
          summary: [
            // This body may later be passed to a model under the existing
            // saved-artifact scope, which never acquired a grant for nutrition.
            ...saved.report.observations
              .filter(
                claim =>
                  claim.section !== 'history' ||
                  claim.sourceReferences.some(ref => ref.source !== 'meal'),
              )
              .map(claim => claim.text),
            ...saved.report.supportedContext
              .filter(claim => !dailyMealNutritionDisplayOnly(claim))
              .map(claim => claim.text),
            ...saved.report.followUpQuestions,
          ].join('\n'),
          // Images, meals and notices have no local history row to cite.
          supportingEvidence: claims.flatMap(claim =>
            claim.sourceReferences.flatMap(ref => {
              const found = bySource.get(
                stableJson([ref.source, ref.recordId]),
              );
              return found ? [found] : [];
            }),
          ),
          contraryEvidence: [] as EvidenceReference[],
          uncertainty: `${compareTimestamps(saved.context.effectiveCutoff, saved.context.interval.toExclusive) < 0 ? 'Partial day. ' : ''}Report cutoff: ${saved.context.effectiveCutoff}. Coverage: ${JSON.stringify(saved.report.coverage)}`,
          missingData: saved.report.coverage
            .filter(
              item => item.status !== 'available' && item.status !== 'empty',
            )
            .map(item => `${item.source}: ${item.status}`),
        },
      ],
    },
    sources: references,
    sourceStatus: 'current' as const,
  };
}
