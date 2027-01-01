import { createConversationListeners } from '../../ragConversation/conversationListeners';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import type { startConversationReportTurn } from '../../ragConversation/startConversationReportTurn';
import {
  canSelectConversationChoice,
  overviewChoiceOptions,
} from '../../ragConversation/selectConversationChoice';
import { dailyRegenerationAdmission } from './dailyRegenerationAdmission';
import { createDailyRefusal } from './useDailyAnalysisPress';

type Regeneration = Parameters<typeof startConversationReportTurn>[6];
export type DailyPressDispatch = 'interrupted' | 'terminal';

/** The existing synchronous send owner marks preparation before its first
 * await, or marks the actual request busy in a noncontinuous session. */
export function dailyTurnAdmitted(store: ConversationSessions, id: number) {
  const snapshot = store.getSnapshot();
  const session = snapshot.sessions.find(item => item.id === id);
  return (
    snapshot.activeId === id && Boolean(session?.preparingSend || session?.busy)
  );
}

export type AcceptedPress = {
  readonly day: string;
  readonly sessionId: number;
  readonly selection: number;
  readonly modelRevision: number | undefined;
  readonly saved: string | undefined;
  readonly owner: (() => boolean) | undefined;
  readonly regenerate: Regeneration;
  readonly savedAction: boolean;
  readonly retryFailedModel: boolean;
  readonly closeDetail: () => void;
  attempt?: () => boolean;
  eligible?: () => boolean;
  dispatching?: boolean;
};

// Like the conversation's already-started turn, the accepted Daily action
// belongs to that conversation, not the particular mounted card. The current
// screen must still admit every read attempt and the eventual dispatch.
function createAcceptedPress() {
  const changes = createConversationListeners();
  let revision = 0;
  let request: AcceptedPress | undefined;
  return {
    ...changes,
    refusal: createDailyRefusal(),
    snapshot: () => revision,
    read: () => request,
    write(next: AcceptedPress | undefined) {
      request = next;
      this.changed();
    },
    changed() {
      revision++;
      changes.emit();
    },
  };
}
const accepted = new WeakMap<
  ConversationSessions,
  ReturnType<typeof createAcceptedPress>
>();

export function acceptedDailyPress(store: ConversationSessions) {
  let owner = accepted.get(store);
  if (!owner) accepted.set(store, (owner = createAcceptedPress()));
  return owner;
}

function activeConversation(store: ConversationSessions) {
  const snapshot = store.getSnapshot();
  return snapshot.sessions.find(item => item.id === snapshot.activeId);
}
export function ownsDailyPress(
  store: ConversationSessions,
  request: AcceptedPress,
) {
  const current = activeConversation(store);
  return (
    request.owner?.() !== false &&
    current?.id === request.sessionId &&
    !current.quarantined &&
    (!current.modelSelectionFailed || request.retryFailedModel) &&
    store.selectionEpoch(request.sessionId) === request.selection &&
    current.modelSelectionAdmissionRevision === request.modelRevision
  );
}
export function admitsDailyPress(
  store: ConversationSessions,
  request: AcceptedPress,
) {
  const selected = activeConversation(store);
  return request.savedAction
    ? dailyRegenerationAdmission(store, selected)?.() === true
    : Boolean(
        selected &&
        canSelectConversationChoice(store, selected, overviewChoiceOptions),
      );
}
