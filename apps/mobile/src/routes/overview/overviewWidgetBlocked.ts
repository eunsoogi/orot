import type { TranslationKey } from '../../i18n';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import {
  possibilityCreateBlocked,
  possibilityCreateRecovery,
  type PossibilityCreateBlocked,
} from './useOverviewPossibilityGeneration';

/** Why a widget's create action is disabled right now. Only a verified
 * conversation cause receives visible copy. */
export type OverviewWidgetBlocked =
  | Exclude<PossibilityCreateBlocked, 'answering'>
  // The conversation history is still being restored; it clears by itself.
  | 'restoring';

export const overviewWidgetBlockedCopy: Record<
  OverviewWidgetBlocked,
  TranslationKey
> = {
  model: 'overview.widget.blocked.model',
  restoring: 'overview.widget.blocked.restoring',
  restore: 'overview.widget.blocked.restore',
  connection: 'overview.widget.blocked.connection',
  saving: 'overview.widget.blocked.saving',
  unsaved: 'overview.widget.blocked.unsaved',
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
 * (#3150). Unknown readiness must not pretend a preparation is underway. */
export function overviewWidgetBlocked(
  store: ConversationSessions,
  session: ConversationSession | undefined,
  canAct?: () => boolean,
): OverviewWidgetBlockedState | undefined {
  const reason = possibilityCreateBlocked(store, session);
  if (reason === 'answering') return undefined;
  if (!reason) return session?.restoring ? { reason: 'restoring' } : undefined;
  return {
    reason,
    recover: possibilityCreateRecovery(store, session, reason, canAct),
  };
}
