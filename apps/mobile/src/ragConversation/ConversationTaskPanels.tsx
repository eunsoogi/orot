import { conversationEntryForSession } from './useConversationEntryIntent';
import { canSelectConversationChoice } from './selectConversationChoice';
import { ConversationInterruptionRecovery } from './ConversationInterruptionRecovery';
import {
  ConversationRetainedActions,
  type RetainedHealthActions,
} from './ConversationRetainedActions';
import type { ReactNode } from 'react';
import {
  ConversationFooterCard,
  useOpenedFooterCards,
} from './ConversationFooterCard';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { ConversationEntryContext } from '../aiFeatures/integration/conversationIntent';
import { todayIdentity } from '../aiFeatures/integration/dailyReportTodayIdentity';
import { t } from '../i18n';
import { DailyReportConversationHeader } from './DailyReportConversationHeader';
import type { ConversationScreenProps } from './ConversationScreenProps';
import type {
  ConversationSession,
  ConversationSessions,
} from './conversationSessions';

type Report = NonNullable<ConversationEntryContext['dailyReport']>;
type Common = {
  store: ConversationSessions;
  session: ConversationSession;
  onOpenSource: (source: EvidenceReference) => void;
};

function reportActions(
  store: ConversationSessions,
  session: ConversationSession,
  cardId: string,
) {
  const { id } = session;
  const revision = session.taskCards?.find(
    card => card.id === cardId,
  )?.revision;
  return {
    select: (target: Report) => {
      store
        .saveTaskCard(id, cardId, {
          kind: 'daily_report',
          identity: target.identity,
          report: target,
        })
        .then(
          () => store.selectDailyReport(id, target),
          () =>
            store.setError(id, t('ragConversation.conversation.restoreFailed')),
        );
    },
    identity: (identity: Report['identity']) =>
      store.saveTaskCard(id, cardId, { kind: 'daily_report', identity }),
    result: async (target: Report) => {
      if (revision === undefined) return;
      try {
        await store.saveTaskCard(
          id,
          cardId,
          {
            kind: 'daily_report',
            identity: target.identity,
            report: target,
          },
          revision,
        );
      } catch {
        store.setError(id, t('ragConversation.conversation.restoreFailed'));
        throw new Error('Unable to retain the report task.');
      }
    },
  };
}

/** Explicit actions and task identities stay bound to the selected conversation. */
export function ConversationTaskHeader({
  store,
  session,
  selectedReport,
  routeKey,
  reportOwner,
  onOpenDailyReport,
  retainedActions,
  visitAction,
  renderReportTask,
  renderSavedReport,
}: Common & {
  selectedReport?: Report;
  routeKey?: string;
  reportOwner: number | null;
  onOpenDailyReport?: () => void;
  retainedActions?: RetainedHealthActions;
  visitAction?: ReactNode;
  renderReportTask?: ConversationScreenProps['renderReportTask'];
  renderSavedReport?: ConversationScreenProps['renderSavedReport'];
}) {
  const { id } = session;
  const report = reportActions(store, session, routeKey ?? 'daily-report');
  const eligible = canSelectConversationChoice(store, session);
  // Retain the entry's appointment identity rather than presenting a second generic visit action.
  const entryOwnsVisit = Boolean(
    session.entryPrompt &&
    conversationEntryForSession(store, id)?.intent === 'visit-questions',
  );
  const guardedReportRequest = (request: (() => void) | undefined) =>
    request &&
    (() => {
      const snapshot = store.getSnapshot();
      const current = snapshot.sessions.find(item => item.id === id);
      if (
        snapshot.activeId !== id ||
        !current ||
        !canSelectConversationChoice(store, current)
      )
        return;
      request();
    });
  const routeCard = session.taskCards?.find(
    card => card.id === (routeKey ?? 'daily-report'),
  );
  const requestInOtherSession = () => {
    const identity = todayIdentity();
    if (!identity) {
      store.setError(id, t('dailyReport.entryError'));
      return;
    }
    store
      .saveTaskCard(id, 'daily-report', { kind: 'daily_report', identity })
      .catch(() =>
        store.setError(id, t('ragConversation.conversation.restoreFailed')),
      );
  };
  const hasStoredReport = Boolean(
    selectedReport &&
    (session.messages.some(
      message =>
        message.dailyReport?.identity.key === selectedReport.identity.key &&
        message.dailyReport.runId === selectedReport.runId &&
        message.dailyReport.revision === selectedReport.revision,
    ) ||
      session.taskCards?.some(
        card =>
          card.task.kind === 'daily_report' &&
          card.task.report?.identity.key === selectedReport.identity.key &&
          card.task.report?.runId === selectedReport.runId &&
          card.task.report?.revision === selectedReport.revision,
      )),
  );
  return (
    <>
      <ConversationRetainedActions
        actions={retainedActions}
        disabled={!eligible}
        visitAction={entryOwnsVisit ? visitAction : undefined}
      />
      <DailyReportConversationHeader
        report={selectedReport}
        disabled={!eligible}
        onRequest={guardedReportRequest(
          renderReportTask
            ? reportOwner !== null && reportOwner !== id
              ? requestInOtherSession
              : undefined
            : onOpenDailyReport,
        )}
      />
      {renderReportTask && (reportOwner === null || reportOwner === id)
        ? renderReportTask(
            report.select,
            report.identity,
            report.result,
            routeCard?.task.kind === 'daily_report'
              ? routeCard.task.report
              : undefined,
            routeCard?.revision,
          )
        : selectedReport && renderSavedReport && !hasStoredReport
          ? renderSavedReport(selectedReport, target =>
              store.selectDailyReport(id, target),
            )
          : null}
    </>
  );
}

/** Reopened task cards reference the existing encrypted outputs, never copied health text. */
export function ConversationStoredTaskCards({
  store,
  onRestart,
  session,
  routeKey,
  renderStoredReportTask,
}: Common & {
  routeKey?: string;
  onRestart?: (question: string) => void;
  durableSessionId: string | null;
  renderStoredReportTask?: ConversationScreenProps['renderStoredReportTask'];
}) {
  const opened = useOpenedFooterCards();
  return (
    <>
      <ConversationInterruptionRecovery
        store={store}
        session={session}
        onRestart={onRestart}
      />
      {session.taskCards
        ?.filter(
          card =>
            card.id !== routeKey &&
            (opened.has(card.id) ||
              !(
                card.task.kind === 'daily_report' &&
                session.messages.some(message => {
                  const task = card.task;
                  return (
                    task.kind === 'daily_report' &&
                    message.dailyReport?.identity.key === task.identity.key &&
                    (!task.report ||
                      (message.dailyReport.runId === task.report.runId &&
                        message.dailyReport.revision === task.report.revision))
                  );
                })
              )),
        )
        .map(card => {
          if (card.task.kind === 'daily_report') {
            const actions = reportActions(store, session, card.id);
            return (
              <ConversationFooterCard key={card.id} id={card.id}>
                {renderStoredReportTask?.(
                  card,
                  actions.select,
                  actions.identity,
                  actions.result,
                  session.id,
                )}
              </ConversationFooterCard>
            );
          }
          // Retain historical artifacts in storage without reopening the retired
          // treatment workflow or exposing new generation/follow-up actions.
          return null;
        })}
    </>
  );
}
