import type { SqlDatabase } from '@orot/storage';
import type { DiseaseHypothesisAnalysis } from '../../diseaseHypotheses/types';
import type {
  SavedSymptomSummary,
  SymptomSummaryStorage,
} from '../../diseaseHypotheses/savedSummaries';
import { hasCompleteSummaryLineage } from '../../diseaseHypotheses/savedSummaries';
import type {
  ArtifactDiscovery,
  ArtifactMetadata,
} from '../../healthEvidence/artifactDiscovery';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { fingerprint } from './evidenceUtils';
import { restoreSymptomSummary } from './symptomSummarySources';
import { revalidateSummaryArtifacts } from '../../storage/summaryArtifactRevalidation';
import { retainedResearchSearchText } from './retainedResearchSearch';
import { readDailyReportArtifact } from './dailyReportArtifactDiscovery';

type SummaryMetadata = ArtifactMetadata & {
  readonly type: 'symptom_summary' | 'disease_possibilities' | 'daily_report';
  readonly inputLineage: 'complete' | 'unknown';
};

type SummaryDiscovery = ArtifactDiscovery<
  SummaryMetadata,
  DiseaseHypothesisAnalysis
>;

function metadata(saved: SavedSymptomSummary): SummaryMetadata {
  const summary = saved.analysis.presentation === 'symptom_summary';
  return {
    type: summary ? 'symptom_summary' : 'disease_possibilities',
    id: saved.id,
    originFeature: summary ? 'symptom_summary' : 'disease_hypotheses',
    originSession: null,
    createdAt: saved.createdAt,
    eventTime: null,
    revision: fingerprint(saved),
    providerId: saved.providerId,
    modelId: saved.modelId,
    completion: 'complete',
    review: 'unreviewed',
    inputLineage: saved.inputLineage ?? 'unknown',
  };
}

function checkCancelled(signal?: AbortSignal) {
  if (signal?.aborted) throw new Error('Artifact discovery was cancelled.');
}

/** Queries saved output in its authoritative store and revalidates dependencies on each detail read. */
export function createSummaryArtifactDiscovery(input: {
  readonly database: SqlDatabase;
  readonly storage: SymptomSummaryStorage;
  readonly data: AiFeatureLocalData;
  readonly registry: LocalEvidenceReferenceRegistry;
}): Omit<SummaryDiscovery, 'read'> & {
  read(
    id: string,
    signal?: AbortSignal,
    mode?: 'saved-source',
  ): ReturnType<SummaryDiscovery['read']>;
  revalidatePage(
    items: readonly { id: string; revision: string }[],
    signal: AbortSignal,
  ): Promise<boolean>;
} {
  return {
    async revalidatePage(items, signal) {
      if (signal.aborted) return false;
      const valid = await revalidateSummaryArtifacts(input.database, items);
      return valid && !signal.aborted;
    },
    async search({ query, cursor, limit, signal }) {
      if (
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > 20 ||
        query.length > 240 ||
        (cursor !== undefined && cursor.length > 512)
      )
        throw new RangeError('Invalid artifact search request.');
      checkCancelled(signal);
      // The existing store owns table creation and lifecycle triggers, including old databases.
      await input.storage.list();
      const result = await input.database.execute(
        `SELECT id, EXISTS (SELECT 1 FROM daily_report_revisions d WHERE d.run_id = run.id) AS daily FROM symptom_summary_runs AS run
         WHERE (? IS NULL OR id < ?)
           AND (NOT EXISTS (SELECT 1 FROM daily_report_revisions d WHERE d.run_id = run.id)
             OR EXISTS (SELECT 1 FROM daily_report_heads h WHERE h.active_run_id = run.id AND h.deleted = 0))
         ORDER BY id DESC LIMIT ?`,
        [cursor ?? null, cursor ?? null, limit + 1],
      );
      checkCancelled(signal);
      const rows = result.rows.slice(0, limit);
      const items: SummaryMetadata[] = [];
      let unavailableCount = 0;
      let unknownLineageCount = 0;
      const needle = query.trim().normalize('NFKC').toLowerCase();
      for (const row of rows) {
        if (typeof row.id !== 'string')
          throw new Error('Invalid saved artifact identity.');
        if (row.daily === 1) {
          const daily = await readDailyReportArtifact({
            ...input,
            id: row.id,
            signal,
          });
          if (!daily) {
            unavailableCount += 1;
            continue;
          }
          const content = daily.content.hypotheses
            .flatMap(section => [
              section.title,
              section.summary,
              section.uncertainty,
              ...section.missingData,
            ])
            .join(' ')
            .normalize('NFKC')
            .toLowerCase();
          if (!needle || content.includes(needle)) items.push(daily.metadata);
          continue;
        }
        const saved = await input.storage.read(row.id);
        // Corrupt, unsupported or concurrently deleted rows stay visible as coverage gaps.
        if (!saved) {
          unavailableCount += 1;
          continue;
        }
        // Querying unknown-lineage prose would reveal whether a removed input appeared in it.
        if (!hasCompleteSummaryLineage(saved)) {
          if (needle) {
            unavailableCount += 1;
            unknownLineageCount += 1;
          } else items.push(metadata(saved));
          continue;
        }
        const content = saved.analysis.hypotheses
          .flatMap(section => [
            section.title,
            section.summary,
            section.uncertainty,
            ...section.missingData,
          ])
          .join(' ')
          .normalize('NFKC')
          .toLowerCase();
        const researchMatch =
          needle && retainedResearchSearchText(saved.sources).includes(needle);
        if (!needle || content.includes(needle) || researchMatch) {
          // A title match must not reveal references belonging to an invalidated result.
          if (
            researchMatch &&
            !(await revalidateSummaryArtifacts(input.database, [
              { id: saved.id, revision: fingerprint(saved) },
            ]))
          )
            unavailableCount += 1;
          else items.push(metadata(saved));
        }
      }
      checkCancelled(signal);
      return {
        items,
        nextCursor:
          result.rows.length > limit ? (rows.at(-1)?.id as string) : null,
        unavailableCount,
        ...(unknownLineageCount ? { unknownLineageCount } : {}),
      };
    },
    async read(id, signal, mode) {
      checkCancelled(signal);
      const daily = await input.database.execute(
        'SELECT run_id FROM daily_report_revisions WHERE run_id = ?',
        [id],
      );
      if (daily.rows.length)
        return readDailyReportArtifact({ ...input, id, signal, mode });
      const saved = await input.storage.read(id);
      if (!saved) return null;
      // Older rows retained citations only; their uncited deleted inputs cannot be revalidated.
      if (!hasCompleteSummaryLineage(saved)) return null;
      const content = await restoreSymptomSummary(
        saved,
        input.registry,
        input.data,
        false,
        mode,
      );
      checkCancelled(signal);
      // Source deletion can remove the artifact while its dependencies are being read.
      const latest = await input.storage.readWithStatus(id);
      checkCancelled(signal);
      if (!latest || 'status' in latest) return null;
      if (fingerprint(latest.summary) !== fingerprint(saved))
        throw new Error('A saved artifact changed during detail read.');
      const changed =
        latest.sourceChanged ||
        (content.savedSummary?.status === 'saved' &&
          content.savedSummary.sourceChanged);
      return {
        metadata: metadata(saved),
        content,
        sources: saved.sources.map(source => source.reference),
        // External references are retained, but restoration does not establish current availability.
        sourceStatus: changed
          ? 'changed'
          : saved.sources.length === 0 ||
              saved.sources.some(
                source =>
                  source.reference.sourceKind === 'external_medical' ||
                  ('kind' in source && source.kind === 'generated_research'),
              )
            ? 'unknown'
            : 'current',
      };
    },
  };
}
