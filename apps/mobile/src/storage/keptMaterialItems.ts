import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { t } from '../i18n';
import { savedBookmarkId } from '../memory/savedBookmarkIds';
import { compact } from '../memory/statementWords';
import { createConversationAnswerMemory } from './conversationAnswerMemoryStore';
import { createHeardCallAnswers } from './heardCallAnswerStore';
import {
  savedBookmarkTables,
  type SavedBookmarkKind,
} from './savedBookmarkIncarnations';
import { createSavedConversationPossibilityReference } from './savedConversationPossibilityReference';
import { createSavedGeneratedReportReferences } from './savedGeneratedReportReferences';
import { hasStorageTable } from './storageTableExists';

/** An AI answer, a report, a question list or a part of a health summary that
 * the memory library keeps a link to. The person can remove the link, and has
 * nothing to edit in it. */
export type KeptMaterial = {
  readonly id: string;
  readonly kind: SavedBookmarkKind;
  readonly artifactId: string;
  readonly savedAt: string;
  /** Its title in the memory library. */
  readonly title: string;
  /** What a person calls it, the usual name first. */
  readonly called: readonly string[];
};
const possibilities = {
  title: 'savedMemory.generatedReportDiseasePossibilities',
  called: ['질병 가능성', '가능성', '보고서', 'possibilities', 'report'],
} as const;
const names = {
  conversation_answer: {
    title: 'historyDisplay.answerMemoryTitle',
    called: ['답변', '대답', 'answer'],
  },
  daily: {
    title: 'savedMemory.generatedReportDaily',
    called: ['일일 요약', '일일 보고서', '보고서', '리포트', 'report'],
  },
  health_summary: {
    title: 'savedMemory.generatedReportHealthSummary',
    called: ['건강 요약', '건강 기록 요약', '요약', '보고서', 'summary'],
  },
  health_summary_section: {
    title: 'savedMemory.generatedReportHealthSummarySection',
    called: ['건강 요약', '부분', '요약', 'summary'],
  },
  disease_possibilities: possibilities,
  conversation_disease_possibilities: possibilities,
  visit_questions: {
    title: 'savedMemory.generatedReportVisitQuestions',
    called: ['진료 질문', '질문 목록', '질문', 'questions'],
  },
} as const;

const prefixOf = (kind: SavedBookmarkKind) =>
  kind === 'conversation_answer'
    ? 'answer'
    : kind === 'daily' || kind === 'health_summary'
      ? 'report'
      : kind;

/** The links that the memory library lists now, by its own readers. */
export async function listKeptMaterial(
  tx: SqlExecutor,
): Promise<KeptMaterial[]> {
  // The readers take a database. Here they read inside the write that runs.
  const done = { rows: [], rowsAffected: 0 };
  const inside: SqlDatabase = {
    execute: (sql, params) => tx.execute(sql, params),
    transaction: async work => {
      await work({
        execute: (sql, params) => tx.execute(sql, params),
        commit: () => done,
        rollback: () => done,
      });
    },
  };
  const current = () => true;
  const ready = async () => undefined;
  const found: { artifactId: string; savedAt: string; reportKind?: string }[] =
    [];
  // The first link of any kind creates this ledger.
  if (!(await hasStorageTable(tx, 'saved_bookmark_incarnations'))) return [];
  found.push(
    ...(await createSavedGeneratedReportReferences(
      inside,
      ready,
      current,
    ).listSavedGeneratedReportReferences()),
    ...(await createSavedConversationPossibilityReference(
      inside,
      ready,
      current,
    ).listBookmarkedConversationPossibilities()),
    ...(
      await createHeardCallAnswers(
        inside,
        ready,
        current,
        createConversationAnswerMemory(inside, ready),
      ).listSavedConversationAnswers()
    ).map(row => ({ ...row, reportKind: 'conversation_answer' })),
  );
  return found.map(({ artifactId, savedAt, reportKind = 'daily' }) => {
    const kind = reportKind as SavedBookmarkKind;
    return {
      id: savedBookmarkId(prefixOf(kind), artifactId),
      kind,
      artifactId,
      savedAt,
      title: t(names[kind].title),
      called: names[kind].called,
    };
  });
}

/** Whether a message uses a word for this kind of thing. */
export const mentionsKept = ({ called }: KeptMaterial, message: string) =>
  called.some(name => compact(message).includes(compact(name)));

/** Removes only the selected link. Its original stays. */
export async function removeKeptMaterial(
  tx: SqlExecutor,
  { kind, artifactId, savedAt }: KeptMaterial,
) {
  const [table, id] = savedBookmarkTables[kind];
  const { rowsAffected } = await tx.execute(
    `DELETE FROM ${table} WHERE ${id} = ? AND saved_at = ?`,
    [artifactId, savedAt],
  );
  if (rowsAffected !== 1) throw new Error('The item is no longer stored.');
}
