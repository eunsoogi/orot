import type { SqlExecutor } from '@orot/storage';
import { t } from '../i18n';
import { sameRequestedName } from '../memory/calledByAnotherName';
import { namesPart, resolvedText } from '../memory/correctedStatement';
import { asksToRemember } from '../manualHistory/asksToRemember';
import { sentencesOf } from '../memory/statementMeaning';
import { peopleIn } from '../memory/statementPeople';
import {
  clarificationName,
  fillStatementReference,
  pointingStatement,
  sameStatementPredicate,
} from '../memory/statementReference';
import { wordsOf } from '../memory/statementWords';
import { admitConversationChange } from './conversationChangeAdmission';
import {
  listConversationChangeItems,
  type ConversationChangeItem,
} from './conversationChangeItems';
import type { ConversationChangeSource } from './conversationChangeSources';
import { isShown } from './conversationChangeTarget';

const medicine = /(?:그|이)\s+약|먹|복용|끊|중단/u;
const questionOrAsk =
  /[?？]|(?:나요|가요|까요|세요|시겠어요|실래요|주세요|줘요|tell me|let me know)\s*[.!。]*$/iu;
const asksMedicine =
  /(?:(?:어떤|어느|무슨)\s+약(?:을|이|은|인지|인가|도|만|\s|$)|약(?:의\s*이름|\s*이름|명)(?:이|은|을)?\s*(?:뭔가요|무엇인가요|뭐예요|뭔지|무엇인지|인가요|알려|말씀)|약(?:이|은|을)?\s+(?:뭔가요|무엇인가요|뭐예요|뭔지|무엇인지|어느\s*(?:것|거)|어떤\s*(?:것|거))|\b(?:which\s+(?:medicine|medication|drug|pill)|what(?:'s|\s+is)?\s+(?:the\s+)?(?:name\s+of\s+(?:the\s+)?)?(?:medicine|medication|drug|pill))\b)/iu;
const asksItem =
  /(?:(?:어떤|어느|무슨)\s+(?:것|거|기억|항목)(?:을|이|은|인지|인가)?\s*(?:말씀하시|가리키시|알려|말씀해|인가)|(?:것|거|기억|항목)(?:이|은)?\s+(?:뭔가요|무엇인가요|뭐예요|뭔지|무엇인지)|which\s+(?:one|item)\s+do you mean)/iu;

/** Only a question about the reference itself can join two user messages. */
function asksAboutReference(said: string, answer: unknown) {
  if (typeof answer !== 'string') return false;
  const notices = [
    t('externalMedicalEvidence.publicSearchUnavailableNotice'),
    t('externalMedicalEvidence.publicSearchConsentNotice'),
    t('externalMedicalEvidence.publicSearchEmptyNotice'),
    t('externalMedicalEvidence.publicSearchLaterFailedNotice'),
  ];
  const body = answer.trim().split(/\n\s*\n/u);
  while (body.length > 1 && notices.includes(body.at(-1)!.trim())) body.pop();
  const cleaned = body.join('\n\n').trim();
  if (!cleaned || peopleIn(cleaned).size > 0) return false;
  const parts = sentencesOf(cleaned)
    .map(part => part.trim())
    .filter(Boolean);
  const target = medicine.test(said) ? asksMedicine : asksItem;
  const matchesTarget = (part: string) =>
    questionOrAsk.test(part) && target.test(part);
  return (
    parts.some(matchesTarget) &&
    parts.every(part => !questionOrAsk.test(part) || matchesTarget(part))
  );
}

/** A pointed statement like "이제 그 약은 안 먹어요" cannot pick one item when
 * this conversation showed several items with the same predicate. */
export function ambiguousPointedTarget(
  question: string,
  shown: ReadonlySet<string>,
  items: readonly ConversationChangeItem[],
) {
  const pointed = pointingStatement(question);
  if (!pointed) return false;
  return (
    items.filter(
      item =>
        isShown(shown, item) &&
        Boolean(resolvedText(pointed, item.text)) &&
        sameStatementPredicate(pointed, item.text),
    ).length > 1
  );
}

export async function leavesReferenceOpen(
  tx: SqlExecutor,
  source: ConversationChangeSource,
) {
  if (source.call || !pointingStatement(source.question)) return false;
  const { rows } = await tx.execute(
    "SELECT json_extract(result_json, '$.answer') AS answer FROM conversation_artifacts WHERE id = ? AND session_id = ?",
    [source.requestId, source.sessionId],
  );
  return asksAboutReference(source.question, rows[0]?.answer);
}

async function priorStatement(
  tx: SqlExecutor,
  source: ConversationChangeSource,
) {
  if (source.call) {
    const { lines, prior, batch } = source.call;
    const said = lines.at(-2);
    return said && lines.at(-1)?.trim() === source.question.trim()
      ? {
          said,
          open:
            !!prior &&
            !prior.wrote() &&
            !batch?.didWrite() &&
            asksAboutReference(said, prior.answer),
        }
      : undefined;
  }
  const { rows } = await tx.execute(
    `SELECT json_extract(prior.result_json, '$.question') AS question,
            json_extract(prior.result_json, '$.answer') AS answer,
            json_extract(prior.result_json, '$.status') AS status,
            json_type(prior.result_json, '$.submittedInput') AS attachment,
            EXISTS(SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id = prior.id) AS deleted,
            EXISTS(SELECT 1 FROM conversation_changes c
              WHERE c.request_id IN (prior.id, current.id) AND c.session_id = prior.session_id
                AND c.state = 'done') AS written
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
    typeof earlier.question === 'string' &&
    earlier.question
    ? {
        said: earlier.question,
        open:
          !earlier.written &&
          asksAboutReference(earlier.question, earlier.answer),
      }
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
  const pointed = prior && pointingStatement(prior.said);
  if (!pointed) return undefined;
  if (!prior?.open) return { status: 'nothing' };
  if (!automaticAllowed && !asksToRemember(prior.said))
    return { status: 'nothing' };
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
    true,
  );
  // A clarification is a fact, so "which one" never becomes a status row.
  return admitted.status === 'refused' ? { status: 'nothing' } : admitted;
}
