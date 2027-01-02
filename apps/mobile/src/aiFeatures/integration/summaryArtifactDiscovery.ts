import type { SqlDatabase } from '@orot/storage';
import type { DiseaseHypothesisAnalysis } from '../../diseaseHypotheses/types';
import type { SymptomSummaryStorage } from '../../diseaseHypotheses/savedSummaries';
import { hasCompleteSummaryLineage } from '../../diseaseHypotheses/savedSummaries';
import type { ArtifactDiscovery } from '../../healthEvidence/artifactDiscovery';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { summariesKeptForDisplayOnly } from '../../storage/savedReportSourceEdits';
import { fingerprint } from './evidenceUtils';
import { openSavedSummaryParent } from './openSavedGeneratedParent';
import {
  savedSummaryMetadata,
  type SavedSummaryMetadata,
} from './savedSummaryMetadata';
import { restoreSymptomSummary } from './symptomSummarySources';
import { readReportClosedToModels } from '../../storage/reportClosedToModels';
import { revalidateSummaryArtifacts } from '../../storage/summaryArtifactRevalidation';
import { retainedResearchSearchText } from './retainedResearchSearch';
import { readDailyReportArtifact } from './dailyReportArtifactDiscovery';

type SummaryDiscovery = ArtifactDiscovery<
  SavedSummaryMetadata,
  DiseaseHypothesisAnalysis
>;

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
    mode?: 'saved-source' | 'as-saved',
  ): ReturnType<SummaryDiscovery['read']>;
  readForModel(
    id: string,
    signal?: AbortSignal,
  ): ReturnType<SummaryDiscovery['read']>;
  revalidatePage(
    items: readonly { id: string; revision: string }[],
    signal: AbortSignal,
  ): Promise<boolean>;
  /** Display of a tapped parent; readers for new use may omit it. */
  openSaved?(id: string): ReturnType<typeof openSavedSummaryParent>;
} {
  const shownOnly = async (id: string) =>
    (
      await input.database.execute(
        `SELECT 1 WHERE ${(await summariesKeptForDisplayOnly(input.database))('?1')}`,
        [id],
      )
    ).rows.length > 0;
  const discovery: ReturnType<typeof createSummaryArtifactDiscovery> = {
    openSaved: id => openSavedSummaryParent(input.database, id),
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
      const shownOnlyRun = await summariesKeptForDisplayOnly(input.database);
      const result = await input.database.execute(
        `SELECT id, EXISTS (SELECT 1 FROM daily_report_revisions d WHERE d.run_id = run.id) AS daily FROM symptom_summary_runs AS run
         WHERE (? IS NULL OR id < ?) AND NOT ${shownOnlyRun('run.id')}
           AND (NOT EXISTS (SELECT 1 FROM daily_report_revisions d WHERE d.run_id = run.id)
             OR EXISTS (SELECT 1 FROM daily_report_heads h WHERE h.active_run_id = run.id AND h.deleted = 0))
         ORDER BY id DESC LIMIT ?`,
        [cursor ?? null, cursor ?? null, limit + 1],
      );
      checkCancelled(signal);
      const rows = result.rows.slice(0, limit);
      const items: SavedSummaryMetadata[] = [];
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
          } else items.push(savedSummaryMetadata(saved));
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
          else items.push(savedSummaryMetadata(saved));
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
      await input.storage.list();
      const daily = await input.database.execute(
        'SELECT run_id FROM daily_report_revisions WHERE run_id = ?',
        [id],
      );
      // A tapped link still lists the sources of a kept Daily Summary.
      if (daily.rows.length && mode)
        return readDailyReportArtifact({ ...input, id, signal, mode });
      if (await shownOnly(id)) return null;
      if (daily.rows.length)
        return readDailyReportArtifact({ ...input, id, signal });
      const saved = await input.storage.read(id);
      if (!saved) return null;
      // Older rows retained citations only; their uncited deleted inputs cannot be revalidated.
      if (!hasCompleteSummaryLineage(saved)) return null;
      const content = await restoreSymptomSummary(
        saved,
        input.registry,
        input.data,
        false,
        mode && 'saved-source',
      );
      checkCancelled(signal);
      // The artifact can be removed, or closed by a source deletion, while its dependencies are being read.
      const latest = await input.storage.readWithStatus(id);
      checkCancelled(signal);
      if (!latest || 'status' in latest || (await shownOnly(id))) return null;
      if (fingerprint(latest.summary) !== fingerprint(saved))
        throw new Error('A saved artifact changed during detail read.');
      const changed =
        latest.sourceChanged ||
        (content.savedSummary?.status === 'saved' &&
          content.savedSummary.sourceChanged);
      return {
        metadata: savedSummaryMetadata(saved),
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
    /** Null also when a result it was built on is closed to models. The check
     * comes last, so a removal during the read counts. */
    async readForModel(id, signal) {
      const saved = await discovery.read(id, signal);
      if (!saved) return null;
      return (await readReportClosedToModels(
        input.database,
        'generated_summary',
        id,
      ))
        ? null
        : saved;
    },
  };
  return discovery;
}
