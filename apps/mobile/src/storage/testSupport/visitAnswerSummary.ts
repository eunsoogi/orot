import { carriedRevision } from '../carriedSummaryRevision';
import { publishCarriedSummary } from '../carriedSummaryStore';
import {
  answerId,
  type visitAnswerSource,
} from './visitAnswerWithFiveQuestions';
import type { SqlDatabase } from '@orot/storage';

/** Stores a summary for the next session that was written from the answer. */
export async function summarizeVisitAnswer(
  {
    db,
    storage,
  }: { readonly db: SqlDatabase } & Parameters<typeof visitAnswerSource>[0],
  claim: string,
) {
  const { sessionId, visitQuestions } = (await storage.read(answerId))!;
  return publishCarriedSummary(db, {
    claims: [claim],
    sources: [
      {
        ...{ kind: 'turn', id: answerId, sessionId },
        revision: carriedRevision.turn(visitQuestions),
      },
    ],
    settled: [],
    createdAt: '2026-12-01T01:00:00.000Z',
  });
}
