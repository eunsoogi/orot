import { ownOverviewPossibilityShortcut } from '../../aiFeatures/integration/overviewConsultedPossibility';
import { retryOwnedInitialPossibility } from './retryOwnedInitialPossibility';
import { useLayoutEffect, useRef, useState } from 'react';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import { subscribeToAppStateChanges } from '../../appEntry/appForeground';
import { AppState } from 'react-native';
import type { ConversationScreenProps } from '../../ragConversation/ConversationScreenProps';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import { immediateConversationChoices } from '../../ragConversation/immediateConversationChoices';
import {
  canSelectConversationChoice,
  overviewChoiceOptions as keepDrafts,
  selectConversationChoice,
} from '../../ragConversation/selectConversationChoice';
import { useOverviewWidgetActionProgress } from './useOverviewWidgetActionProgress';
import {
  overviewCreateUndecided,
  possibilityCreateBlocked,
  possibilityCreateRecovery,
} from './possibilityCreateBlocked';
import { useHeldCreatePress } from './useHeldCreatePress';
import { t } from '../../i18n';

export {
  possibilityCreateBlocked,
  possibilityCreateRecovery,
} from './possibilityCreateBlocked';

/** Generation remains bound to the exact selected active request owner. */
export function useOverviewPossibilityGeneration({
  store,
  session,
  lease,
  admitted,
  isCurrent,
  actionsCurrent,
  presentable = false,
  ownership,
  send,
}: {
  store: ConversationSessions;
  session: ConversationSession | undefined;
  lease: Readonly<{ id: string; version: number }> | null | undefined;
  admitted: boolean;
  isCurrent: () => boolean;
  actionsCurrent?: () => boolean;
  /** The route can offer the action, whatever the conversation says. */
  presentable?: boolean;
  ownership?: NavigationRouteOwnership;
  send?: ConversationScreenProps['onSend'];
}) {
  const generation = useOverviewWidgetActionProgress(
    store,
    session?.id,
    'possibilities',
  );
  const current = () => {
    if (!session || !lease) return false;
    const attached = store.savedReportLease(session.id);
    return (
      isCurrent() &&
      actionsCurrent?.() !== false &&
      AppState.currentState === 'active' &&
      store.ownsActiveSession(session.id) &&
      attached?.id === lease.id &&
      attached.version === lease.version &&
      !store.getSnapshot().sessions.find(row => row.id === session.id)
        ?.dailyReport
    );
  };
  const pending = useRef<AbortController | undefined>(undefined);
  useLayoutEffect(() => () => pending.current?.abort(), [store, ownership]);
  const surfaceAvailable = Boolean(
    admitted &&
    !generation.busy &&
    session &&
    lease &&
    store.possibilityRollback?.has(session.id, lease),
  );
  const sessionId = session?.id;
  const leaseId = lease?.id;
  const leaseVersion = lease?.version;
  useLayoutEffect(() => {
    const rollback = store.possibilityRollback;
    if (
      !surfaceAvailable ||
      !ownership ||
      sessionId === undefined ||
      leaseId === undefined ||
      leaseVersion === undefined ||
      !rollback
    )
      return;
    const retainedLease = { id: leaseId, version: leaseVersion };
    const retire = () => {
      rollback.retireOverviewRetry(sessionId, retainedLease).catch(() => {});
    };
    const route = ownership.subscribe(() => {
      if (!ownership.isCurrent()) retire();
    });
    // Only route or session replacement retires the offered retry. A retry
    // that the user starts has its own shorter foreground lease below.
    return () => {
      route();
      retire();
    };
  }, [surfaceAvailable, ownership, sessionId, leaseId, leaseVersion, store]);
  const retryRollback =
    surfaceAvailable && ownership && session && lease
      ? () => {
          const rollback = store.possibilityRollback;
          if (
            !rollback ||
            pending.current ||
            !current() ||
            !ownership.isCurrent()
          )
            return;
          const controller = new AbortController();
          pending.current = controller;
          const owns = () =>
            !controller.signal.aborted && ownership.isCurrent() && current();
          const route = ownership.subscribe(() => {
            if (!owns()) controller.abort();
          });
          const phase = subscribeToAppStateChanges(next => {
            if (next !== 'active') controller.abort();
          });
          rollback
            .takeOverviewRetry(session.id, lease, controller.signal, owns)
            .then(stamp => {
              if (stamp && owns())
                store.publishPossibilityRollbackStamp(session.id, stamp);
            })
            .catch(() => {})
            .finally(() => {
              route();
              phase.remove();
              if (pending.current === controller) pending.current = undefined;
            });
        }
      : undefined;
  const exactRetryId =
    admitted &&
    !generation.busy &&
    session?.unsavedCount === 1 &&
    !session.busy &&
    !session.restoring &&
    !session.quarantined
      ? session.unsavedOverviewPossibilityTurnId
      : undefined;
  const retryInitial =
    exactRetryId && session && ownership
      ? () =>
          retryOwnedInitialPossibility(
            store,
            session.id,
            exactRetryId,
            ownership,
            current,
            pending,
          )
      : undefined;
  const canCreate = Boolean(
    !surfaceAvailable &&
    !exactRetryId &&
    !generation.busy &&
    admitted &&
    send &&
    lease &&
    session &&
    !session.dailyReport &&
    !session.retryingSave &&
    canSelectConversationChoice(store, session, keepDrafts),
  );
  const create = () => {
    if (generation.isRunning() || !canCreate || !send || !session || !lease)
      return;
    immediateConversationChoices(
      store,
      session.id,
      {
        possibilities: () => {
          selectConversationChoice(store, 'possibilities', current, {
            ...keepDrafts,
            directOverviewPossibilityRequest: true,
          });
        },
      },
      ownOverviewPossibilityShortcut(send, session.id, lease, current),
      undefined,
      current,
      operation => generation.observe(session.id, operation),
      keepDrafts,
    )?.possibilities?.();
  };
  const blocked = canCreate
    ? undefined
    : possibilityCreateBlocked(store, session);
  const undecided = Boolean(
    presentable &&
    send &&
    !surfaceAvailable &&
    !exactRetryId &&
    !generation.busy &&
    overviewCreateUndecided(store, session),
  );
  const [failed, setFailed] = useState(false);
  const { held, hold } = useHeldCreatePress({
    store,
    kind: 'possibilities',
    subject: undefined,
    present: presentable && actionsCurrent?.() !== false,
    ready: canCreate,
    blocked: Boolean(blocked),
    start: create,
    fail: () => setFailed(true),
  });
  return {
    canCreate: canCreate || undecided,
    create: () => {
      setFailed(false);
      if (canCreate) create();
      else if (undecided) hold();
    },
    busy: generation.busy,
    held,
    /** The press that waited for the conversation ended without a request. */
    startFailure:
      failed && !blocked && !generation.busy && !held
        ? {
            text: t('overview.artifact.error'),
            kind: 'generation' as const,
            dismiss: () => setFailed(false),
          }
        : undefined,
    retryRollback: retryRollback ?? retryInitial,
    blocked,
    recover: surfaceAvailable
      ? undefined
      : possibilityCreateRecovery(store, session, blocked, actionsCurrent),
  };
}
