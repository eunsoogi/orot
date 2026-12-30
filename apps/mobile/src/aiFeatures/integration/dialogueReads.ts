import type { DialogueReads } from './answerReads';
import type { ColdRagCompletion } from './coldRagCompletion';

/** The earlier answers and the report that a question carried along. */
export const dialogueReads = ({
  historySources,
  reportReferences,
  historicalDialogueParents = [],
}: Pick<
  ColdRagCompletion,
  'historySources' | 'reportReferences' | 'historicalDialogueParents'
>): DialogueReads => ({
  references: [...historySources, ...reportReferences],
  answers: historicalDialogueParents,
});
