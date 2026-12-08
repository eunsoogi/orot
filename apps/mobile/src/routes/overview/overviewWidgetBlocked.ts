import type { TranslationKey } from '../../i18n';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import {
  possibilityCreateBlocked,
  possibilityCreateRecovery,
  type PossibilityCreateBlocked,
} from './useOverviewPossibilityGeneration';

/** Why a widget's create action is disabled right now. Every disabled
 * action on At a Glance states one of these; there is no reasonless state. */
export type OverviewWidgetBlocked =
  | PossibilityCreateBlocked
  // The conversation history is still being restored; it clears by itself.
  | 'restoring'
  // Any other not-yet-ready conversation, such as a model still being chosen.
  | 'conversation';

export const overviewWidgetBlockedCopy: Record<
  OverviewWidgetBlocked,
  TranslationKey
> = {
  model: 'overview.widget.blocked.model',
  restoring: 'overview.widget.blocked.restoring',
  restore: 'overview.widget.blocked.restore',
  connection: 'overview.widget.blocked.connection',
  answering: 'overview.widget.blocked.answering',
  saving: 'overview.widget.blocked.saving',
  unsaved: 'overview.widget.blocked.unsaved',
  conversation: 'overview.widget.blocked.conversation',
};

/** The recovery action's title, only for reasons the user can clear. */
export const overviewWidgetRecoveryCopy: Partial<
  Record<OverviewWidgetBlocked, TranslationKey>
> = {
  model: 'overview.widget.recover.retry',
  connection: 'overview.widget.recover.retry',
  restore: 'overview.widget.recover.retry',
  unsaved: 'overview.widget.recover.save',
};

export type OverviewWidgetBlockedState = {
  readonly reason: OverviewWidgetBlocked;
  /** The conversation's own recovery for `reason`, when one exists. */
  readonly recover?: () => void;
};

/** Name the reason a widget that cannot create now is blocked. The
 * conversation causes are the ones the Possibility widget already states
 * (#3150); a state with no named cause still says the conversation is not
 * ready, so the user never sees an unexplained disabled action. */
export function overviewWidgetBlocked(
  store: ConversationSessions,
  session: ConversationSession | undefined,
): OverviewWidgetBlockedState {
  const reason: OverviewWidgetBlocked =
    possibilityCreateBlocked(store, session) ??
    (session?.restoring ? 'restoring' : 'conversation');
  return {
    reason,
    recover:
      reason === 'restoring' || reason === 'conversation'
        ? undefined
        : possibilityCreateRecovery(store, session, reason),
  };
}
