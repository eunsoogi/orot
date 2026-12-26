import { DailyReportContextSchema, RecapResultSchema } from '@orot/domain';
import type { SqlDatabase } from '@orot/storage';
import { dailyReportModelStatements } from '../aiFeatures/integration/dailyReportMealNutrition';
import { parseConversationVisitQuestionReference } from '../ragConversation/conversationVisitQuestionReference';
import { carriedRevision } from '../storage/carriedSummaryRevision';
import type { CarriedSummarySource } from '../storage/carriedSummaryStore';
import { readRestingOnMarked } from '../storage/carriedSummaryMarkedRecords';
import { readCarriedVisit } from '../storage/carriedSummarySourceCheck';
import type { CarriedTurn } from '../storage/carriedSummaryTurns';
import { createDailyReportStorage } from '../storage/dailyReportStorage';
import { readReportClosedToModels } from '../storage/reportClosedToModels';
import { summaryNode } from '../storage/savedResultLine';
import { recordMarkedDeleted } from '../storage/typedDeletionMarkers';
import { carriedTurnReportKind } from './carriedTurnReportKind';
import type { CarriedReportEntry } from './summaryRequest';

export type LoadedReport = Readonly<{
  entry: CarriedReportEntry;
  sources: readonly CarriedSummarySource[];
}>;

/** An unreadable row is left out. It must not stop every later summary. */
function parsed(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

const paragraphs = (text: string) =>
  text.split(/\n+/u).flatMap(line => line.trim() || []);

async function visitOf(database: SqlDatabase, id: string) {
  const visit = await readCarriedVisit(database, id);
  if (!visit) return;
  const { title, at, revision } = visit;
  return {
    visit: { ...(title ? { title } : {}), at },
    source: { kind: 'visit', id, revision } satisfies CarriedSummarySource,
  };
}

/** A report that was saved as a Conversation turn. */
export async function loadTurnReport(
  database: SqlDatabase,
  turn: CarriedTurn,
): Promise<LoadedReport | undefined> {
  const kind = carriedTurnReportKind(turn);
  if (!kind) return;
  const source: CarriedSummarySource = {
    kind: 'turn',
    id: turn.id,
    revision: carriedRevision.turn(turn.visitQuestions),
    sessionId: turn.sessionId,
  };
  const base = {
    kind,
    madeAt: turn.createdAt,
    ...(turn.question ? { request: turn.question } : {}),
  };
  if (kind !== 'visit_questions') {
    const window = (
      turn.healthPattern as
        | { window?: { fromInclusive?: unknown; toExclusive?: unknown } }
        | null
        | undefined
    )?.window;
    const claims = paragraphs(turn.answer);
    return claims.length
      ? {
          entry: {
            ...base,
            ...(typeof window?.fromInclusive === 'string' &&
            typeof window.toExclusive === 'string'
              ? {
                  period: {
                    from: window.fromInclusive,
                    to: window.toExclusive,
                  },
                }
              : {}),
            claims,
          },
          sources: [source],
        }
      : undefined;
  }
  const reference = parseConversationVisitQuestionReference(
    turn.visitQuestions,
  )!;
  const visit = await visitOf(database, reference.appointmentId);
  return {
    entry: {
      ...base,
      ...(visit ? { visit: visit.visit } : {}),
      claims: reference.candidates.map(({ questionText, rationale }) =>
        [questionText, rationale].filter(text => text.trim()).join(' '),
      ),
    },
    sources: [source, ...(visit ? [visit.source] : [])],
  };
}

/** The active version of a day, through the strict read that also closes a day
 * whose records changed. `later` means that it could not be checked right now. */
export async function loadDailyReport(
  database: SqlDatabase,
  runId: string,
  signal: AbortSignal,
): Promise<LoadedReport | 'later' | undefined> {
  const raw = (
    await database.execute(
      'SELECT r.result_json FROM symptom_summary_runs r JOIN daily_report_heads h ON h.active_run_id = r.id AND h.deleted = 0 WHERE r.id = ?',
      [runId],
    )
  ).rows[0]?.result_json;
  if (typeof raw !== 'string') return;
  const context = DailyReportContextSchema.safeParse(
    (parsed(raw) as { context?: unknown } | undefined)?.context,
  );
  if (!context.success) return;
  const { identity } = context.data;
  const saved = await createDailyReportStorage(database).lookup(
    identity,
    signal,
  );
  if (saved.status === 'error') return 'later';
  if (saved.status !== 'saved' || saved.runId !== runId) return;
  if (await readReportClosedToModels(database, 'generated_summary', runId))
    return;
  if (
    (await readRestingOnMarked(database, 'SELECT ?', [summaryNode + runId]))
      .length
  )
    return;
  const claims = dailyReportModelStatements(saved.report);
  return claims.length
    ? {
        entry: { kind: 'daily_summary', day: identity.localDate, claims },
        sources: [{ kind: 'daily', id: runId, revision: '' }],
      }
    : undefined;
}

const recordingMarked = (recap: string) =>
  `(${recordMarkedDeleted(`${recap}.recording_id`, "'source_record'")})`;

/** The recap of a recording, with the title and time of its visit. */
export async function loadRecapReport(
  database: SqlDatabase,
  recordingId: string,
): Promise<LoadedReport | undefined> {
  const raw = (
    await database.execute(
      `SELECT payload_json FROM recap_results r WHERE r.recording_id = ? AND r.saved = 1 AND NOT ${recordingMarked('r')}`,
      [recordingId],
    )
  ).rows[0]?.payload_json;
  if (typeof raw !== 'string') return;
  const recap = RecapResultSchema.safeParse(parsed(raw));
  if (!recap.success) return;
  const { appointmentId, preparedQuestions, questions } = recap.data;
  const visit = await visitOf(database, appointmentId);
  if (!visit) return;
  const claims = questions.map(result => {
    const question = preparedQuestions.find(
      ({ id }) => id === result.questionId,
    )!.questionText;
    return {
      question,
      status: result.status,
      ...(result.answers.length
        ? {
            answers: result.answers.map(
              ({ summary, inferredRole, speakerUncertainty }) => ({
                summary,
                inferredRole,
                speakerUncertainty,
              }),
            ),
          }
        : {}),
    };
  });
  return {
    entry: { kind: 'recording_recap', visit: visit.visit, claims },
    sources: [
      { kind: 'recap', id: recordingId, revision: carriedRevision.recap(raw) },
      visit.source,
    ],
  };
}

/** Saved days and recaps that a summary without an earlier one may start from,
 * newest first. Reports saved as turns come with the conversation. */
export async function listEarlierReports(database: SqlDatabase) {
  const { rows } = await database.execute(
    `SELECT * FROM (
      SELECT 'daily' AS kind, r.id, r.created_at AS at FROM daily_report_heads h
        JOIN symptom_summary_runs r ON r.id = h.active_run_id
        WHERE h.deleted = 0 AND NOT EXISTS (SELECT 1 FROM conversation_invalid_summaries i WHERE i.id = r.id)
      UNION ALL SELECT 'recap', c.recording_id, v.effective_at FROM recap_results c
        JOIN appointments v ON v.id = json_extract(c.payload_json, '$.appointmentId') WHERE c.saved = 1
        AND NOT ${recordingMarked('c')} AND NOT (${recordMarkedDeleted('v.id', "'appointment'")}))
     ORDER BY at DESC, id DESC LIMIT 100`,
  );
  return rows.map(row => ({
    kind: row.kind as 'daily' | 'recap',
    id: String(row.id),
    at: String(row.at),
  }));
}
