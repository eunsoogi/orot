import {
  legacyResearchPeriodAvailable,
  researchPeriodPolicies,
} from './legacyResearchPeriodQuarantine';
import { rowsByKey } from './rowsByKey';
import type { EvidenceReference } from '@orot/agent-runtime';
import { retainedResearchMetadata } from '../aiFeatures/integration/retainedResearchSearch';
import type { ResearchArtifact } from './researchArtifactStorage';
import type { SqlExecutor } from '@orot/storage';
import { reportSourceEdited } from './savedReportSourceEdits';
import { decodeConversationArtifact } from './conversationArtifactCodec';
import { requireNonPhotoSources } from '../conversationTools/conversationArtifactSources';

export function researchArtifactRowId(id: string): number | null {
  const match = /^research-([1-9]\d*)$/u.exec(id);
  const value = match ? Number(match[1]) : NaN;
  return Number.isSafeInteger(value) ? value : null;
}

const unchanged = (id: string) =>
  `NOT EXISTS (SELECT 1 FROM research_artifact_invalid invalid WHERE invalid.id = ${id})`;

/** SQL condition: research row `id` may serve a model, a tool or a new result.
 * One whose cited source was edited or deleted stays closed, also after an undo. */
export const researchOpenToNewUse = (id: string) =>
  `${unchanged(id)} AND NOT ${reportSourceEdited('generated_research', `'research-' || ${id}`)}`;

/** The same transaction can validate a parent immediately before saving its descendant. */
export const readResearchArtifact = (tx: SqlExecutor, id: string) =>
  researchArtifactReader(tx, [id])(id);

/** The same check for each of `ids`, with one read of each table for all. */
export const researchArtifactReader = (
  tx: SqlExecutor,
  ids: readonly string[],
) => rowReader(tx, ids, researchOpenToNewUse('research_artifacts.id'));

/** Display only: the snapshot as it was saved, whether or not a source it
 * cites was edited or deleted since, its period can be verified or its inputs
 * are all known. Hidden, removed and rewritten results stay closed. */
export const readSavedResearch = (tx: SqlExecutor, id: string) =>
  rowReader(tx, [id], unchanged('research_artifacts.id'), true)(id);

function rowReader(
  tx: SqlExecutor,
  ids: readonly string[],
  available: string,
  display = false,
) {
  const known = ids.flatMap(id => researchArtifactRowId(id) ?? []);
  const keys = known.map(String);
  const wanted = 'SELECT CAST(value AS INTEGER) FROM json_each(?1)';
  const snapshots = rowsByKey(
    tx,
    keys,
    `SELECT CAST(id AS TEXT) AS key, snapshot_json FROM research_artifacts WHERE id IN (${wanted}) AND ${available}`,
  );
  const policies = researchPeriodPolicies(tx, known);
  // Asked only for a result that names its conversation, so that a database
  // without conversations can still open the others.
  const openSessions = rowsByKey(
    tx,
    keys,
    `SELECT CAST(a.id AS TEXT) AS key FROM research_artifacts a
      JOIN conversation_artifact_sessions s
        ON s.id = CASE WHEN json_valid(a.snapshot_json) THEN json_extract(a.snapshot_json, '$.originSession') END
      JOIN conversation_artifact_generation g ON s.generation = g.generation
      WHERE a.id IN (${wanted}) AND g.singleton = 1 AND s.hidden = 0`,
  );
  return async (id: string): Promise<ResearchArtifact | null> => {
    const rowId = researchArtifactRowId(id);
    if (rowId === null) return null;
    const key = String(rowId);
    const item = decodeResearchArtifact(
      rowId,
      (await snapshots(key))[0]?.snapshot_json,
      display,
    );
    if (
      item &&
      !display &&
      !(await legacyResearchPeriodAvailable(tx, item, policies))
    )
      return null;
    if (item?.originSession && !(await openSessions(key)).length) return null;
    return item;
  };
}

/** Revalidate persisted source links and reject unsupported text before exposing a saved snapshot.
 * Only a `display` read accepts a web result whose inputs are not fully known. */
export function decodeResearchArtifact(
  id: unknown,
  serialized: unknown,
  display = false,
): ResearchArtifact | null {
  if (
    typeof id !== 'number' ||
    !Number.isSafeInteger(id) ||
    id < 1 ||
    typeof serialized !== 'string'
  )
    return null;
  try {
    const value = JSON.parse(serialized);
    const source = value.source;
    // Nothing can say whether an unlisted input of an older web row was deleted.
    if (
      !display &&
      source?.kind === 'public_web_search' &&
      (value.inputLineage !== 'complete' || !Array.isArray(value.inputSources))
    )
      return null;
    const inputSources = value.inputSources ?? [];
    const validatedInputs = decodeConversationArtifact(
      JSON.stringify({
        id: 'validation',
        sessionId: 'validation',
        createdAt: '2026-01-01T00:00:00.000Z',
        providerId: 'validation',
        modelId: 'validation',
        status: 'complete',
        question: 'validation',
        answer: 'validation',
        sources: inputSources,
        citations: [],
      }),
    );
    if (
      !source ||
      typeof source !== 'object' ||
      !['publication', 'public_web_search'].includes(source.kind) ||
      source.status !== 'historical_snapshot' ||
      typeof value.createdAt !== 'string' ||
      !Number.isFinite(Date.parse(value.createdAt)) ||
      typeof value.originFeature !== 'string' ||
      !value.originFeature ||
      !validatedInputs ||
      (value.originSession !== undefined &&
        value.originSession !== null &&
        (typeof value.originSession !== 'string' || !value.originSession)) ||
      (value.providerId !== null && typeof value.providerId !== 'string') ||
      (value.modelId !== null && typeof value.modelId !== 'string')
    )
      return null;
    if (
      source.kind === 'publication'
        ? value.generatedText !== null
        : typeof value.generatedText !== 'string' || !value.generatedText.trim()
    )
      return null;
    const match =
      source.kind === 'publication' && typeof source.url === 'string'
        ? /^https:\/\/europepmc\.org\/article\/([A-Za-z0-9._-]{1,80})\/([A-Za-z0-9._-]{1,80})$/u.exec(
            source.url,
          )
        : null;
    if (source.kind === 'publication' && !match) return null;
    const reference: EvidenceReference = {
      sourceKind: 'external_medical',
      sourceId: source.kind === 'publication' ? 'europe-pmc' : 'public-web',
      sourceRevision: 'snapshot',
      evidenceId: 'snapshot',
      evidenceRevision: 'snapshot',
      effectiveTime: null,
      reviewState: 'unknown',
      locator:
        source.kind === 'publication'
          ? {
              provider: 'Europe PMC',
              source: match![1],
              recordId: match![2],
              title: source.title,
              originalUrl: source.url,
              publicationDate: source.publicationDate,
              updatedDate: source.updatedDate,
              retrievedAt: source.retrievedAt,
            }
          : {
              kind: 'public_web_search',
              sources: source.sources,
              retrievedAt: source.retrievedAt,
            },
    };
    const validated = retainedResearchMetadata([reference])[0];
    if (
      !validated ||
      JSON.stringify(validated) !== JSON.stringify(source) ||
      !validated.retrievedAt ||
      validated.retrievedAt !== value.createdAt
    )
      return null;
    return {
      id,
      createdAt: value.createdAt,
      originFeature: value.originFeature,
      originSession: value.originSession ?? null,
      providerId: value.providerId,
      modelId: value.modelId,
      source: validated,
      generatedText: value.generatedText,
      inputSources: requireNonPhotoSources(validatedInputs.sources),
    };
  } catch {
    return null;
  }
}
