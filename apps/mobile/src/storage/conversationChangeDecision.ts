import type { SqlExecutor } from '@orot/storage';
import {
  explicitlyAsksToEdit,
  pointsBack,
} from '../memory/conversationChangeRequest';
import type { ProposedConversationChange } from '../memory/conversationChangeText';
import { namesSomething } from '../memory/statementNames';
import { pointingStatement } from '../memory/statementReference';
import { admitConversationChange } from './conversationChangeAdmission';
import {
  admitClarifiedStatement,
  leavesReferenceOpen,
} from './conversationChangeClarification';
import type { ConversationChangeBatch } from './conversationChangeBatch';
import type { ConversationChangeSource } from './conversationChangeSources';

/** An unresolved change request stays a refusal. An unresolved statement can
 * be kept in the person's own words without changing the older fact. */
export async function decideConversationChange(
  tx: SqlExecutor,
  source: ConversationChangeSource,
  change: ProposedConversationChange,
  automaticAllowed: boolean,
  verifiedFact?: string,
  batch?: ConversationChangeBatch,
): ReturnType<typeof admitConversationChange> {
  if (await leavesReferenceOpen(tx, source)) return { status: 'nothing' };
  const clarified = await admitClarifiedStatement(tx, source, automaticAllowed);
  if (clarified) return clarified;
  const admitted = await admitConversationChange(
    tx,
    source,
    change,
    automaticAllowed,
    verifiedFact,
    batch,
  );
  const { question } = source;
  if (
    pointingStatement(question) &&
    (admitted.status !== 'admitted' || admitted.action === 'save')
  )
    return { status: 'nothing' };
  if (
    admitted.status !== 'refused' ||
    change.action === 'save' ||
    explicitlyAsksToEdit(question) ||
    (pointsBack(question) && !namesSomething(question))
  )
    return admitted;
  if (!automaticAllowed) return { status: 'nothing' };
  const original = await admitConversationChange(
    tx,
    source,
    { item: 'memory', action: 'save', from: question.trim() },
    automaticAllowed,
  );
  return original.status === 'refused' ? { status: 'nothing' } : original;
}
