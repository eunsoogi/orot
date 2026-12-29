import {
  keepSavedPeriod,
  type ReadOnlyPeriodValidation,
} from './readOnlyPeriodValidation';
import {
  legacyResearchPeriodAvailable,
  markResearchPeriodPolicy,
} from './legacyResearchPeriodQuarantine';
import {
  createManualHistoryRepository,
  localQueryTimestampKey,
  type SqlDatabase,
  type SqlExecutor,
} from '@orot/storage';
import {
  isPeriodSummarySource,
  type SavedSummarySource,
} from '../diseaseHypotheses/savedSummaries';
import { reportSourceEdited } from './savedReportSourceEdits';
import { assertRetainedEvidenceCurrent } from './retainedEvidenceFreshness';
import { setupResearchInputGuards } from './researchInputGuards';
import { setupPeriodRecordMarks } from './periodRecordMarks';
import { persistedPeriodTopics } from './measurementPeriodTopic';
import {
  decodeResearchArtifact,
  readResearchArtifact,
} from './researchArtifactCodec';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';

export async function researchGeneration(tx: SqlExecutor): Promise<number> {
  const result = await tx.execute(
    'SELECT generation FROM research_artifact_generation WHERE singleton = 1',
  );
  const value = result.rows[0]?.generation;
  if (typeof value !== 'number' || !Number.isSafeInteger(value))
    throw new Error('Research retention generation is unavailable.');
  return value;
}

/** Removing a snapshot runs its dependency guards in the same transaction. */
export async function removeResearchArtifact(
  database: SqlDatabase,
  ensure: () => Promise<void>,
  id: number,
) {
  if (!Number.isSafeInteger(id) || id < 1)
    throw new Error('Invalid research identity.');
  await ensure();
  await database.transaction(async tx => {
    await tx.execute('DELETE FROM research_artifacts WHERE id = ?', [id]);
  });
}

/** Rebuild the lexical projection from validated snapshots without changing their revisions. */
export async function rebuildResearchSearch(
  tx: SqlExecutor,
  database: SqlDatabase,
) {
  await tx.execute('DELETE FROM research_artifact_sources');
  await tx.execute('DELETE FROM research_artifact_periods');
  let cursor = 0;
  for (;;) {
    const result = await tx.execute(
      `SELECT id, snapshot_json, ${reportSourceEdited('generated_research', "'research-' || id")} AS edited
       FROM research_artifacts WHERE id > ? ORDER BY id LIMIT 100`,
      [cursor],
    );
    if (!result.rows.length) break;
    for (const row of result.rows) {
      if (typeof row.id !== 'number' || !Number.isSafeInteger(row.id))
        throw new Error('Invalid research identity.');
      const item = decodeResearchArtifact(row.id, row.snapshot_json);
      let current = item;
      if (
        item &&
        (row.edited || !(await legacyResearchPeriodAvailable(tx, item)))
      ) {
        // Preserve removal cascades without admitting quarantined or out-of-date content as reusable evidence.
        await indexResearchInputs(tx, item.id, item.inputSources);
        cursor = row.id;
        continue;
      }
      if (item) {
        try {
          await appendResearchInputs(
            tx,
            database,
            row.id,
            item.inputSources,
            keepSavedPeriod,
          );
        } catch (error) {
          if (!(error instanceof RetainedSourceInvalidError)) throw error;
          // A cited AI result may be hidden or gone. The saved text stays and
          // only leaves the search; every read for new use checks again.
          await indexResearchInputs(tx, item.id, item.inputSources);
          current = null;
        }
      }
      const text = current
        ? JSON.stringify({
            source: current.source,
            generatedText: current.generatedText,
          })
            .normalize('NFKC')
            .toLowerCase()
        : '';
      await tx.execute(
        'UPDATE research_artifacts SET search_text = ? WHERE id = ?',
        [text, row.id],
      );
      cursor = row.id;
    }
  }
}

/** A detail is unavailable if a cited input has changed or disappeared.
 * #3142: a changed period aggregate keeps the saved result; periods are
 * validated only when the result is saved. */
export async function readCurrentResearch(
  tx: SqlExecutor,
  database: SqlDatabase,
  id: string,
) {
  const item = await readResearchArtifact(tx, id);
  if (!item) return null;
  try {
    await assertRetainedEvidenceCurrent(
      tx,
      item.inputSources,
      createManualHistoryRepository(database),
      false,
      undefined,
      keepSavedPeriod,
    );
    return item;
  } catch {
    return null;
  }
}

/** Dependency rows are a rebuildable projection; the encrypted snapshot is authoritative. */
export async function setupResearchInputs(tx: SqlExecutor) {
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS research_artifact_sources (artifact_id INTEGER NOT NULL, record_kind TEXT NOT NULL, record_id TEXT NOT NULL, PRIMARY KEY (artifact_id, record_kind, record_id))',
  );
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS research_artifact_periods (artifact_id INTEGER NOT NULL, topic TEXT NOT NULL, from_key TEXT NOT NULL, to_key TEXT NOT NULL, PRIMARY KEY (artifact_id, topic, from_key, to_key))',
  );
  await tx.execute(
    'CREATE INDEX IF NOT EXISTS research_artifact_periods_scope ON research_artifact_periods (topic, from_key, to_key)',
  );
  await tx.execute(
    'CREATE INDEX IF NOT EXISTS research_artifact_source_lookup ON research_artifact_sources (record_kind, record_id)',
  );
  await tx.execute(
    'CREATE INDEX IF NOT EXISTS research_artifact_source_id ON research_artifact_sources (record_id)',
  );
  await setupResearchInputGuards(tx);
  await setupPeriodRecordMarks(tx, 'generated_research');
  await tx.execute(
    "CREATE TABLE IF NOT EXISTS research_period_policy (artifact_id INTEGER PRIMARY KEY NOT NULL, status TEXT NOT NULL CHECK(status IN ('current','quarantined')))",
  );
  await tx.execute(
    'CREATE TRIGGER IF NOT EXISTS research_period_policy_removed AFTER DELETE ON research_artifacts BEGIN DELETE FROM research_period_policy WHERE artifact_id=OLD.id; END',
  );
  const legacy = await tx.execute(
    'SELECT id,snapshot_json FROM research_artifacts WHERE NOT EXISTS (SELECT 1 FROM research_period_policy p WHERE p.artifact_id=research_artifacts.id)',
  );
  for (const row of legacy.rows) {
    const item = decodeResearchArtifact(row.id, row.snapshot_json);
    if (item) {
      await markResearchPeriodPolicy(
        tx,
        item.id,
        await legacyResearchPeriodAvailable(tx, item),
      );
      // Restored snapshots may predate dependency projections. Rebuild deletion edges
      // immediately, without making a quarantined snapshot reusable.
      await indexResearchInputs(tx, item.id, item.inputSources);
    }
  }
}

/** Bind all admitted inputs and validate them in the same transaction as the research write. */
export async function appendResearchInputs(
  tx: SqlExecutor,
  database: SqlDatabase,
  id: number,
  sources: readonly SavedSummarySource[],
  validatePeriod?: ReadOnlyPeriodValidation,
) {
  if (!sources.length) return;
  await assertRetainedEvidenceCurrent(
    tx,
    sources,
    createManualHistoryRepository(database),
    true,
    undefined,
    validatePeriod,
  );
  await indexResearchInputs(tx, id, sources);
}

/** Rebuild only typed dependency identities from an already decoded snapshot.
 * Quarantine blocks reuse, not the owner's later explicit source-deletion cascades. */
async function indexResearchInputs(
  tx: SqlExecutor,
  id: number,
  sources: readonly SavedSummarySource[],
) {
  for (const source of sources) {
    if (isPeriodSummarySource(source)) {
      const from = localQueryTimestampKey(source.scope.window.fromInclusive);
      const to = localQueryTimestampKey(source.scope.window.toExclusive);
      for (const topic of persistedPeriodTopics(
        source.scope,
        source.measurementKinds,
      ))
        await tx.execute(
          'INSERT OR IGNORE INTO research_artifact_periods VALUES (?, ?, ?, ?)',
          [id, topic, from, to],
        );
    } else if ('kind' in source) {
      await tx.execute(
        'INSERT OR IGNORE INTO research_artifact_sources VALUES (?, ?, ?)',
        [id, source.kind, source.id],
      );
    } else {
      for (const sourceId of [
        source.reference.sourceId,
        source.reference.evidenceId,
      ])
        await tx.execute(
          'INSERT OR IGNORE INTO research_artifact_sources VALUES (?, ?, ?)',
          [id, 'source_identity', sourceId],
        );
      for (const record of source.records)
        await tx.execute(
          'INSERT OR IGNORE INTO research_artifact_sources VALUES (?, ?, ?)',
          [id, record.kind, record.id],
        );
    }
  }
}
