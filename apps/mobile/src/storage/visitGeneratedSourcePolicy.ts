import {
  ensureSavedReportSourceEdits,
  reportSourceEdited,
} from './savedReportSourceEdits';
import { savedResultInUse } from './savedResultInUse';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { decodeConversationArtifact } from './conversationArtifactCodec';
import { rowsByKey, wantedKeys } from './rowsByKey';
import { hasTable } from './schemaInstalled';
import { answerReduced } from './visitQuestionsTakenOut';
import { generatedSourceReads } from '../agent/visitQuestions/generatedSourceReads';
import type { SqlExecutor } from '@orot/storage';
import type { VisitQuestion } from '@orot/domain';
import {
  assertGeneratedVisitQuestionSource,
  GeneratedVisitSourceInvalidError,
} from '../agent/visitQuestions/generatedVisitQuestionValidation';

type Sources = NonNullable<VisitQuestion['generatedArtifactSources']>;

/** A quarantined generated parent must not reappear as prose in a prepared or official question. */
export const visitGeneratedSourcesAvailable = (
  tx: SqlExecutor,
  sources: VisitQuestion['generatedArtifactSources'],
) => visitGeneratedSourceCheck(tx, sources ?? [])(sources);

/** The same check for questions that together cite `all`. It judges each cited
 * result once, and reads all of them with the same few statements. */
export function visitGeneratedSourceCheck(tx: SqlExecutor, all: Sources) {
  const reads = generatedSourceReads(tx, all);
  const outOfUse = outOfUseCheck(tx, all);
  const judge = async (source: Sources[number]) => {
    try {
      await assertGeneratedVisitQuestionSource(
        {
          sourceKind: 'generated_artifact',
          sourceId: source.id,
          sourceRevision: source.revision,
          evidenceId: source.id,
          evidenceRevision: source.revision,
          locator: { kind: 'generated_artifact', type: source.type },
          effectiveTime: null,
          reviewState: 'unknown',
          content: '',
        },
        {
          sourceRecordIds: [],
          sourceRecordRevisions: [],
          sourceDates: [],
          generatedArtifactSource: source,
        },
        tx,
        undefined,
        reads,
      );
      return true;
    } catch (error) {
      if (!(error instanceof GeneratedVisitSourceInvalidError)) throw error;
      // Out of use, not quarantined: the saved question keeps its text, and
      // reusing this source still runs the full check that failed here.
      return outOfUse(source);
    }
  };
  const judged = new Map<string, boolean>();
  return async (sources: VisitQuestion['generatedArtifactSources']) => {
    for (const source of sources ?? []) {
      if (source.type === 'daily_report') continue; // Daily-report validity has its own calendar/lineage contract.
      const { kind, type, id, revision } = source;
      const key = JSON.stringify([kind, type, id, revision]);
      const available = judged.get(key) ?? (await judge(source));
      judged.set(key, available);
      if (!available) return false;
    }
    return true;
  };
}

/** Such a question is kept for display only. It used to be deleted, so model
 * evidence and tools must leave it out. */
export const restsOnEditedSource = (
  tx: SqlExecutor,
  sources: VisitQuestion['generatedArtifactSources'],
) => editedSourceCheck(tx, sources ?? [])(sources);

/** The same check for questions that together cite `all`. */
export function editedSourceCheck(tx: SqlExecutor, all: Sources) {
  const outOfUse = outOfUseCheck(tx, all);
  return async (sources: VisitQuestion['generatedArtifactSources']) => {
    for (const source of sources ?? []) if (await outOfUse(source)) return true;
    return false;
  };
}

/** The earlier result was closed by an edited or deleted source, or it was
 * deleted, hidden or changed itself. */
function outOfUseCheck(tx: SqlExecutor, all: Sources) {
  let prepared: ReturnType<typeof savedResultInUse> | undefined;
  const prepare = async () => {
    await ensureSavedReportSourceEdits(tx);
    return savedResultInUse(tx);
  };
  const check = (kind: Sources[number]['kind']) => {
    const ids = all.flatMap(source => (source.kind === kind ? source.id : []));
    return {
      closed: rowsByKey(tx, ids, async () => {
        const inUse = await (prepared ??= prepare());
        return `SELECT wanted.value AS key FROM json_each(?1) wanted
          WHERE ${reportSourceEdited(kind, 'wanted.value')} OR NOT ${inUse(kind, 'wanted.value')}`;
      }),
      changed: rowsByKey(tx, ids, changedResults(tx, kind)),
    };
  };
  const checks = {
    generated_conversation: check('generated_conversation'),
    generated_summary: check('generated_summary'),
    generated_research: check('generated_research'),
  };
  return async ({ kind, id, revision }: Sources[number]) => {
    const { closed, changed } = checks[kind];
    if ((await closed(id)).length) return true;
    const rows = await changed(id);
    if (kind !== 'generated_conversation' || !rows.length)
      return rows.length > 0;
    const answer = decodeConversationArtifact(rows[0]!.result_json);
    return !answer || fingerprint(answer) !== revision;
  };
}

/** For an answer: the person deleted some questions of it after the question
 * here was built on it. One that was built on the remaining answer stays in
 * use, so its text is compared. For an earlier summary or research: it was
 * written again under its ID. The question stays as it was saved.
 * (`savedResultInUse` knows this of an answer.) */
function changedResults(tx: SqlExecutor, kind: Sources[number]['kind']) {
  if (kind === 'generated_conversation')
    return `SELECT a.id AS key, a.result_json FROM conversation_artifacts a WHERE a.id IN (${wantedKeys}) AND ${answerReduced('a.id')}`;
  const [table, key] =
    kind === 'generated_summary'
      ? (['conversation_invalid_summaries', 'id'] as const)
      : (['research_artifact_invalid', "'research-' || id"] as const);
  return async () =>
    (await hasTable(tx, table))
      ? `SELECT ${key} AS key FROM ${table} WHERE ${key} IN (${wantedKeys})`
      : undefined;
}
