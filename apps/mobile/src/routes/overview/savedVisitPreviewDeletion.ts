import type {
  RestoredSavedVisitQuestions,
  SavedVisitQuestionsLoadState,
} from '../../aiFeatures/integration/savedVisitQuestionTypes';
import { usesGeneratedSources } from '../../aiFeatures/integration/savedVisitQuestionCommitFence';
import { citationsUseDeletion } from '../../ragConversation/conversationHealthDeletion';
import {
  removedRecord,
  type RemovedRecord,
} from '../../storage/localDataClearEvents';

/** A deletion seen while a read was in flight, with the facts its own event
 * carried (a later removal of a reused ID must not change them), or a
 * conversation hide or removal, which names no IDs. */
export type HeldDeletion =
  | {
      readonly ids: ReadonlySet<string>;
      readonly facts: ReadonlyMap<string, RemovedRecord | undefined>;
    }
  | { readonly conversations: true };

/** A committed conversation hide or removal. */
export const conversationRemoval: HeldDeletion = { conversations: true };

export function holdDeletion(ids: ReadonlySet<string>): HeldDeletion {
  return { ids, facts: new Map([...ids].map(id => [id, removedRecord(id)])) };
}

/** Whether a committed deletion can touch shown saved questions, judged on
 * their resolved (original) citations. */
export function savedQuestionsUseDeletion(
  saved: RestoredSavedVisitQuestions,
  deletedIds: ReadonlySet<string>,
  lookup: (id: string) => RemovedRecord | undefined = removedRecord,
) {
  return citationsUseDeletion(
    saved.questions.flatMap(question =>
      question.citations.map(item => saved.resolveCitation?.(item) ?? item),
    ),
    deletedIds,
    lookup,
  );
}

/** Whether a read result must be read again before it is published: a
 * deletion held since the read started can touch a ready result, or a read
 * that a change overlapped failed. */
export function readAgainAfter(
  saved: SavedVisitQuestionsLoadState,
  held: readonly HeldDeletion[],
) {
  if (saved.status !== 'ready')
    return held.length > 0 || saved.failureReason === 'changed_saved_questions';
  return held.some(event =>
    'conversations' in event
      ? usesGeneratedSources(saved.questions)
      : savedQuestionsUseDeletion(saved, event.ids, id => event.facts.get(id)),
  );
}
