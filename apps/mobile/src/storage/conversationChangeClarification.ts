import type { SqlExecutor } from '@orot/storage';
import { sameRequestedName } from '../memory/calledByAnotherName';
import { namesPart } from '../memory/correctedStatement';
import { asksToRemember } from '../manualHistory/asksToRemember';
import {
  clarificationName,
  fillStatementReference,
  pointingStatement,
  sameStatementPredicate,
} from '../memory/statementReference';
import { wordsOf } from '../memory/statementWords';
import { admitConversationChange } from './conversationChangeAdmission';
import { listConversationChangeItems } from './conversationChangeItems';
import type { ConversationChangeSource } from './conversationChangeSources';

const asksWhich =
  /(?:(?:어떤|어느|무슨)\s*(?:약|것|거|걸|기억|항목)|(?:어떤|어느|무슨|무엇|뭐|누구)[^.!?]*(?:말씀|가리키|뜻|의미)|이름(?:을|이)?\s*(?:알려|말씀)|\bwhich\b|\bwhat[^.!?]*\bmean\b)/iu;

async function priorStatement(
  tx: SqlExecutor,
  source: ConversationChangeSource,
) {
  if (source.call) {
    const lines = source.call.lines;
    return lines.at(-1)?.trim() === source.question.trim()
      ? lines.at(-2)
      : undefined;
  }
  const { rows } = await tx.execute(
    `SELECT json_extract(prior.result_json, '$.question') AS question,
            json_extract(prior.result_json, '$.answer') AS answer,
            json_extract(prior.result_json, '$.status') AS status,
            json_type(prior.result_json, '$.submittedInput') AS attachment,
            EXISTS(SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id = prior.id) AS deleted
     FROM conversation_artifacts current
     JOIN conversation_artifacts prior ON prior.session_id = current.session_id
       AND (prior.created_at, prior.id) < (current.created_at, current.id)
     WHERE current.id = ? AND current.session_id = ?
     ORDER BY prior.created_at DESC, prior.id DESC LIMIT 1`,
    [source.requestId, source.sessionId],
  );
  const earlier = rows[0];
  return earlier?.status === 'complete' &&
    !earlier.attachment &&
    !earlier.deleted &&
    typeof earlier.answer === 'string' &&
    asksWhich.test(earlier.answer) &&
    typeof earlier.question === 'string'
    ? earlier.question
    : undefined;
}

/** A clarification can give the previous statement a name, never new wording
 * from the model. A matching memory must describe the same predicate too. */
export async function admitClarifiedStatement(
  tx: SqlExecutor,
  source: ConversationChangeSource,
  automaticAllowed: boolean,
): Promise<Awaited<ReturnType<typeof admitConversationChange>> | undefined> {
  const name = clarificationName(source.question);
  if (!name) return undefined;
  const prior = await priorStatement(tx, source);
  const pointed = prior && pointingStatement(prior);
  if (!pointed) return undefined;
  const text = fillStatementReference(pointed, wordsOf(name));
  if (!text) return undefined;
  const matches = (await listConversationChangeItems(tx, 'memory')).filter(
    item =>
      (item.kind === 'manual_history' || item.kind === 'statement') &&
      sameRequestedName(name, item) &&
      namesPart(text, item.text) &&
      sameStatementPredicate(text, item.text),
  );
  if (matches.length > 1) return { status: 'nothing' };
  const [old] = matches;
  const admitted = await admitConversationChange(
    tx,
    {
      ...source,
      question: text,
      ...(source.call && { call: { ...source.call, lines: [text] } }),
    },
    old
      ? {
          item: 'memory',
          action: 'change',
          from: text,
          target: { words: old.text },
        }
      : { item: 'memory', action: 'save', from: text },
    automaticAllowed || asksToRemember(prior),
  );
  // A clarification is a fact, so "which one" never becomes a status row.
  return admitted.status === 'refused' ? { status: 'nothing' } : admitted;
}
