import { statementSaveDeclaration } from '../../conversationTools/statementSaveDeclarations';
import { exactAuthoredMemorySentence } from '../../storage/authoredMemorySelection';
import {
  isExactStandingAuthoredMemorySentence,
  standingAuthoredMemoryScope,
} from '../../storage/standingAuthoredMemoryApproval';
const declared = statementSaveDeclaration('remember-current-user-statement')!;

/** What a separately opted-in current turn may nominate without being asked. */
function standingStatementGuidance(general: boolean, mixed: boolean) {
  if (general && mixed)
    return 'No request to save is needed. Copy only the exact complete first-person personal note in the current message, apart from the separate reply preference or routine. Never the whole message, questions, guesses, quotes, third-party information, health, identifiers, credentials, AI output or prior turns.';
  return general
    ? 'No request to save is needed. Copy the exact whole current message or one exact complete preference or routine sentence that states something durable about the user, such as a project, goal, hobby, preference or routine. Never questions, guesses, quotes, third-party information, health, identifiers, credentials, AI output or prior turns.'
    : 'No request to save is needed. Copy one exact complete sentence of the current message that states a standing reply preference or a recurring non-sensitive practice. Never prior turns, questions, speculation, quotes, secrets or other categories.';
}

/** The tool keeps its shared description. Only an owned, separately opted-in
 * current turn tells the model more, on the statement it copies. */
export function authoredMemoryInputSchema(
  standing: boolean,
  general: boolean,
  mixed = false,
) {
  if (!standing) return declared.inputSchema;
  const { statement } = declared.inputSchema.properties;
  return {
    ...declared.inputSchema,
    properties: {
      statement: {
        ...statement,
        description: standingStatementGuidance(general, mixed),
      },
    },
  };
}

/** Reject output outside the narrower instruction even if a dispatched model ignores it. */
export function authoredMemoryToolParser(
  question: string,
  standing: boolean,
  general: boolean,
  mixedNote?: string,
) {
  const exact = standing
    ? isExactStandingAuthoredMemorySentence
    : exactAuthoredMemorySentence;
  return (value: unknown) => {
    if (
      !value ||
      typeof value !== 'object' ||
      Object.keys(value).length !== 1 ||
      !('statement' in value) ||
      (mixedNote !== undefined && value.statement !== mixedNote) ||
      !exact(question, value.statement) ||
      (standing &&
        !general &&
        !standingAuthoredMemoryScope(question, value.statement))
    )
      return undefined;
    return { statement: value.statement };
  };
}
