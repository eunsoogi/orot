import type { ConversationScreenProps } from './ConversationScreenProps';
import type { ConversationFileReceipt } from './conversationFileNativeModule';
import { conversationSelectedFilePorts } from './conversationSelectedFileAuthorization';
import type { ConversationSessions } from './conversationSessionTypes';
import {
  runConversationFileTurn,
  type ConversationFileTurnResult,
} from './runConversationFileTurn';

/**
 * Sends one staged file with one question. Every model takes the same steps:
 * 1) hold the current model selection,
 * 2) for a model that receives the file outside the device, require the
 *    Settings consent for exactly what that model receives,
 * 3) read the file once and answer through the shared Conversation workflow.
 * No step asks about an individual file.
 */
export async function dispatchConversationFileSend(input: {
  readonly store: ConversationSessions;
  readonly id: number;
  readonly draftKey: string;
  readonly receipt: ConversationFileReceipt;
  readonly selectedLabel: string;
  readonly signal: AbortSignal;
  readonly isCurrent: () => boolean;
  readonly onConsumed: () => void;
  readonly send?: ConversationScreenProps['onSend'];
  readonly ports?: typeof conversationSelectedFilePorts;
}): Promise<ConversationFileTurnResult> {
  const {
    store,
    id,
    signal,
    isCurrent,
    send,
    ports = conversationSelectedFilePorts,
  } = input;
  const current = () => !signal.aborted && isCurrent();
  const session = store.getSnapshot().sessions.find(item => item.id === id);
  if (!current() || !session) return { status: 'cancelled' };
  const draft = Object.freeze({
    text: session.draft,
    editRevision: session.draftEditRevision ?? 0,
  });

  const route = await ports.authorization();
  if (!current()) return { status: 'cancelled' };
  if (!route) return { status: 'route_changed' };
  if (!send) return { status: 'unavailable' };
  const grant = route.selected.remoteProcessing
    ? await ports.grant(route.selected, signal)
    : undefined;
  if (!current()) return { status: 'cancelled' };
  if (!route.current()) return { status: 'route_changed' };
  if (grant === null || grant?.current() === false)
    return { status: 'missing_settings_consent' };
  return runConversationFileTurn({ ...input, send, draft, route, grant });
}
