import type { DialogueReads } from './answerReads';
import type { ColdRagCompletion } from './coldRagCompletion';

/** The earlier answers and the report that a question carried along. */
export const dialogueReads = ({
  historySources,
  reportReferences,
  historicalDialogueParents = [],
  entryContext,
}: Pick<
  ColdRagCompletion,
  | 'historySources'
  | 'reportReferences'
  | 'historicalDialogueParents'
  | 'entryContext'
>): DialogueReads => ({
  references: [...historySources, ...reportReferences],
  answers: historicalDialogueParents,
  report: entryContext?.dailyReport,
});
