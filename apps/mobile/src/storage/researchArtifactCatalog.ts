import type { SqlDatabase } from '@orot/storage';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { decodeResearchArtifact } from './researchArtifactCodec';
import type { ResearchArtifact } from './researchArtifactStorage';
import { closeMemoriesOfConversation } from './savedMemorySourceState';
import { notifyLocalSourceDeleted } from './localDataClearEvents';
import { hasStorageTable } from './storageTableExists';

export type SavedResearchCatalogRow = Readonly<{
  id: number;
  revision: string;
  createdAt: string | null;
  title: string | null;
  originSession: string | null;
  unavailable: boolean;
}>;

export type SavedResearchDetail = Readonly<{
  row: SavedResearchCatalogRow;
  artifact: ResearchArtifact | null;
}>;

export type ResearchDeletionOutcome = 'deleted' | 'changed' | 'failed';

export type PreparedResearchDeletion =
  | Readonly<{
      status: 'ready';
      id: number;
      commit: () => Promise<ResearchDeletionOutcome>;
    }>
  | Readonly<{ status: 'unavailable' }>;

function researchDisplayTitle(
  source: ResearchArtifact['source'],
): string | null {
  if (source.kind === 'publication') return source.title.trim() || null;
  return source.sources[0]?.title?.trim() || null;
}

/**
 * List all saved research snapshots in Records, including unlinked snapshots
 * (`originSession === null`) and quarantined/unavailable snapshots without
 * exposing unavailable body text.
 */
export async function listSavedResearchCatalog(
  database: SqlDatabase,
  ensure: () => Promise<void>,
): Promise<readonly SavedResearchCatalogRow[]> {
  await ensure();
  if (!(await hasStorageTable(database, 'research_artifacts'))) return [];
  const hasInvalid = await hasStorageTable(
    database,
    'research_artifact_invalid',
  );
  const hasPolicy = await hasStorageTable(database, 'research_period_policy');
  const { rows } = await database.execute(
    `SELECT r.id, r.snapshot_json,
       ${hasInvalid ? 'EXISTS (SELECT 1 FROM research_artifact_invalid i WHERE i.id = r.id)' : '0'} AS invalid_row,
       ${hasPolicy ? "EXISTS (SELECT 1 FROM research_period_policy p WHERE p.artifact_id = r.id AND p.status = 'quarantined')" : '0'} AS quarantined
     FROM research_artifacts r
     ORDER BY r.id DESC`,
  );
  const items: SavedResearchCatalogRow[] = [];
  for (const row of rows) {
    if (
      typeof row.id !== 'number' ||
      !Number.isSafeInteger(row.id) ||
      typeof row.snapshot_json !== 'string'
    )
      continue;
    const decoded = decodeResearchArtifact(row.id, row.snapshot_json);
    const unavailable =
      !decoded || row.invalid_row === 1 || row.quarantined === 1;
    items.push({
      id: row.id,
      revision: fingerprint(row.snapshot_json),
      createdAt: decoded?.createdAt ?? null,
      title: unavailable ? null : researchDisplayTitle(decoded.source),
      originSession: decoded?.originSession ?? null,
      unavailable,
    });
  }
  return items;
}

/** Read a single saved research detail for display in Records. Never exposes
 * hidden or invalid content when the snapshot is unavailable. */
export async function readSavedResearchDetail(
  database: SqlDatabase,
  ensure: () => Promise<void>,
  id: number,
): Promise<SavedResearchDetail | null> {
  if (!Number.isSafeInteger(id) || id < 1) return null;
  const rows = await listSavedResearchCatalog(database, ensure);
  const row = rows.find(item => item.id === id);
  if (!row) return null;
  if (row.unavailable) return { row, artifact: null };
  const result = await database.execute(
    'SELECT snapshot_json FROM research_artifacts WHERE id = ?',
    [id],
  );
  const raw = result.rows[0]?.snapshot_json;
  if (typeof raw !== 'string' || fingerprint(raw) !== row.revision) return null;
  const artifact = decodeResearchArtifact(id, raw);
  if (!artifact)
    return { row: { ...row, unavailable: true, title: null }, artifact: null };
  return { row, artifact };
}

/**
 * Prepare safe permanent deletion of one saved research snapshot by numeric ID.
 * Rechecks exact ID and snapshot revision inside the commit transaction.
 */
export async function prepareResearchArtifactDeletion(
  database: SqlDatabase,
  ensure: () => Promise<void>,
  id: number,
  expectedRevision: string,
): Promise<PreparedResearchDeletion> {
  if (!Number.isSafeInteger(id) || id < 1) return { status: 'unavailable' };
  await ensure();
  if (!(await hasStorageTable(database, 'research_artifacts')))
    return { status: 'unavailable' };
  const initial = await database.execute(
    'SELECT snapshot_json FROM research_artifacts WHERE id = ?',
    [id],
  );
  const raw = initial.rows[0]?.snapshot_json;
  if (typeof raw !== 'string' || fingerprint(raw) !== expectedRevision)
    return { status: 'unavailable' };

  let consumed = false;
  return {
    status: 'ready',
    id,
    async commit(): Promise<ResearchDeletionOutcome> {
      if (consumed) return 'changed';
      consumed = true;
      const state: { outcome: ResearchDeletionOutcome } = {
        outcome: 'failed',
      };
      const abortTx = new Error('Research deletion aborted.');
      try {
        await database.transaction(async tx => {
          const current = await tx.execute(
            'SELECT snapshot_json FROM research_artifacts WHERE id = ?',
            [id],
          );
          const currentRaw = current.rows[0]?.snapshot_json;
          if (
            typeof currentRaw !== 'string' ||
            fingerprint(currentRaw) !== expectedRevision
          ) {
            state.outcome = 'changed';
            throw abortTx;
          }
          const deleted = await tx.execute(
            'DELETE FROM research_artifacts WHERE id = ?',
            [id],
          );
          if (deleted.rowsAffected !== 1) throw abortTx;
          await closeMemoriesOfConversation(tx);
          state.outcome = 'deleted';
        });
      } catch (error) {
        if (error !== abortTx) return 'failed';
      }
      if (state.outcome === 'deleted') {
        const artifactId = `research-${id}`;
        notifyLocalSourceDeleted('local', new Set([artifactId]), {
          artifactIds: new Set([artifactId]),
        });
      }
      return state.outcome;
    },
  };
}
