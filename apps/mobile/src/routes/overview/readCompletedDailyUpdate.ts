import type { DailyReportIdentity } from '@orot/domain';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import type { OverviewDailyReportState } from './readOverviewDailyReport';
import type { OverviewDailyPublication } from './overviewDailyPublication';

type Saved = Extract<OverviewDailyReportState, { status: 'saved' }>;

export async function readCompletedDailyUpdate({
  request,
  store,
  sessionId,
  previous,
  publication,
  afterRead,
  epoch,
  signal,
  current,
  confirmProtection,
}: {
  request: ReturnType<ConversationSessions['sendOwnedPrompt']>;
  store: ConversationSessions;
  sessionId: number;
  previous: Saved;
  publication: OverviewDailyPublication;
  afterRead: number;
  epoch: number;
  signal: AbortSignal;
  current: () => boolean;
  confirmProtection: () => Promise<boolean>;
}): Promise<Saved | undefined> {
  const live = () =>
    !signal.aborted &&
    current() &&
    previous.presentationOwner?.() === true &&
    store.getSnapshot().activeId === sessionId;
  const exactTarget = (
    identity: DailyReportIdentity,
    runId: string,
    revision: number,
  ) =>
    identity.key === previous.value.context.identity.key &&
    (runId !== previous.value.runId || revision !== previous.value.revision);
  if (!live()) return;
  const completed = await request.completion;
  if (!live() || completed.status !== 'completed') return;
  const select = () => {
    const messages = store
      .getSnapshot()
      .sessions.find(session => session.id === sessionId)?.messages;
    const matches = messages?.filter(
      message =>
        message.role === 'assistant' &&
        !message.incomplete &&
        !message.restoredHistory &&
        message.retainedTurnId === completed.identity.messageId &&
        message.content === completed.answer,
    );
    return matches?.length === 1 ? matches[0]?.dailyReport : undefined;
  };
  const target = select();
  if (
    !target ||
    !exactTarget(target.identity, target.runId, target.revision) ||
    !(await confirmProtection()) ||
    !live()
  )
    return;
  const next = await publication.waitFor(
    target,
    signal,
    epoch,
    afterRead,
    live,
  );
  if (
    next?.status !== 'saved' ||
    next.value.context.identity.key !== target.identity.key ||
    next.value.runId !== target.runId ||
    next.value.revision !== target.revision ||
    !(await confirmProtection()) ||
    !live() ||
    select() !== target ||
    next.presentationOwner?.() !== true
  )
    return;
  return next;
}
