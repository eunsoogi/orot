import type { JsonObject } from '@orot/model-runtime';
import { conversationToolDeclarations } from '../../conversationTools/conversationToolDeclarations';
import type { ConversationToolContext } from '../../conversationTools/conversationToolContext';
import { namesStoredOriginal } from '../../conversationTools/generatedSaveRequest';
import { hasConversationMemoryCommand } from '../../manualHistory/conversationHistoryIntent';
import type { ConversationColdResumeDescriptor } from '../../storage/conversationColdResumeDescriptor';
import { parseStableJson } from './evidenceUtils';
import type { AiFeatureLocalData } from './localData';

/** Who asked a question. It decides which tools and saves the question gets. */
export type TurnOrigin = Pick<
  ConversationToolContext,
  'inputOrigin' | 'spokenRequest' | 'memoryCommand'
>;

/** Written with a point, so that a continuation gets the tools it began with. */
export const captureTurnOrigin = (observer?: TurnOrigin): JsonObject => ({
  inputOrigin: observer?.inputOrigin ?? null,
  spokenRequest: observer?.spokenRequest === true,
  memoryCommand: observer?.memoryCommand === true,
});

const declared = Object.values(conversationToolDeclarations);
const recordingTool = conversationToolDeclarations.recordingTranscript.id;
/** Saves that only the user's own words get, also those of earlier versions. */
const ownSaves = new Set<string>([
  ...declared.filter(({ kind }) => kind === 'action').map(({ id }) => id),
  'save-ordinary-conversation-memory',
  'remember-prior-user-statement',
  'remember-current-user-statement',
]);
/** A view that only a typed question gets. */
const typedOnlyView = 'overview_steps';

type SavedTool = {
  id: string;
  inputSchema?: { properties?: { view?: { enum?: readonly unknown[] } } };
};
/** The origin of a saved question, or an error when it is not certain. A point
 * saved without its origin names it only through the tools it was given: each
 * sign has to agree, and the exact comparison of the input still follows. */
export function readTurnOrigin(
  { reconstruction, exactInput, request }: ConversationColdResumeDescriptor,
  data: Pick<AiFeatureLocalData, 'findSavedRecordings'>,
): TurnOrigin {
  const saved = reconstruction.origin as JsonObject | undefined;
  if (saved) {
    const { inputOrigin, spokenRequest, memoryCommand } = saved;
    return {
      ...(inputOrigin === 'composer' || inputOrigin === 'shortcut'
        ? { inputOrigin }
        : {}),
      ...(spokenRequest === true ? { spokenRequest } : {}),
      ...(memoryCommand === true ? { memoryCommand } : {}),
    };
  }
  const { tools } = parseStableJson(exactInput) as {
    tools: readonly SavedTool[];
  };
  if (
    tools.some(tool =>
      tool.inputSchema?.properties?.view?.enum?.includes(typedOnlyView),
    )
  )
    return {
      inputOrigin: 'composer',
      ...(namesStoredOriginal(request) || hasConversationMemoryCommand(request)
        ? { memoryCommand: true }
        : {}),
    };
  const { actions } = reconstruction.invocation as JsonObject;
  const search = reconstruction.publicSearch as JsonObject | undefined;
  if (
    data.findSavedRecordings &&
    search?.literatureOnly !== true &&
    Array.isArray(actions) &&
    !tools.some(tool => tool.id === recordingTool) &&
    !actions.some(action => ownSaves.has(String((action as JsonObject).id)))
  )
    return { inputOrigin: 'shortcut' };
  throw new Error('The origin of the saved question is not known.');
}
