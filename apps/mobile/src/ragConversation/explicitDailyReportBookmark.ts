import {
  latestReportArtifact,
  latestConversationPossibilityArtifact,
} from './semanticReportBookmarkSender';
import { openSavedGeneratedReportReferences } from '../memory/openSavedGeneratedReportReferences';
import { conversationExecutionNative } from './conversationExecutionNative';
import { tellReportBookmark } from './tellReportBookmark';
import { explicitReportBookmarkCommand } from './explicitReportBookmarkCommand';
import { Alert, AppState } from 'react-native';
import {
  captureReportBookmarkOwner,
  type ReportBookmarkVisibility,
} from './reportBookmarkOwnership';
import { t } from '../i18n';
import type { ConversationSessions } from './conversationSessions';
import { visibleSavedHistoryDisplay } from './conversationSavedHistoryDisplay';

export type ReportBookmarkOwner = Readonly<{
  store: ConversationSessions;
  id: number;
  current?: ReportBookmarkVisibility;
}>;
type DailyTarget = Readonly<{
  artifactId: string;
  runId: string;
  date: string;
}>;

/** The conversation the request was typed in, while it can still be saved from.
 * Which screen or app is in front does not matter here. */
function savableSession({ store, id }: ReportBookmarkOwner) {
  const session = store.getSnapshot().sessions.find(row => row.id === id);
  return session &&
    !session.quarantined &&
    !session.restoring &&
    !session.modelSelectionPending &&
    !session.modelSelectionFailed &&
    !session.leaseRefreshRequired
    ? session
    : undefined;
}

/** A new request starts only from the conversation in front. */
export function currentReportBookmarkOwner(owner: ReportBookmarkOwner) {
  return AppState.currentState === 'active' &&
    owner.store.getSnapshot().activeId === owner.id &&
    (!owner.current || owner.current())
    ? savableSession(owner)
    : undefined;
}

function candidates(session: NonNullable<ReturnType<typeof savableSession>>) {
  const targets = new Map<string, DailyTarget>();
  for (const { row } of visibleSavedHistoryDisplay(session) ?? []) {
    if (row.kind === 'answer' && !row.partial && row.dailyReport)
      targets.set(row.dailyReport.runId, {
        artifactId: row.id,
        runId: row.dailyReport.runId,
        date: row.dailyReport.identity.localDate,
      });
  }
  for (const row of session.messages)
    if (
      row.role === 'assistant' &&
      row.dailyReport &&
      row.retainedTurnId &&
      !row.incomplete &&
      !row.streaming
    )
      targets.set(row.dailyReport.runId, {
        artifactId: row.retainedTurnId,
        runId: row.dailyReport.runId,
        date: row.dailyReport.identity.localDate,
      });
  return [...targets.values()];
}

/** Only an explicit, whole-message, local command is handled; never ask a model to find a bookmark.
 * The app saves the link itself whichever model is selected, so nothing is sent for the command. */
export function handleExplicitDailyReportBookmark(
  owner: ReportBookmarkOwner,
): boolean {
  const { store, id } = owner;
  const draftOwner = store.getSnapshot().sessions.find(row => row.id === id);
  if (!draftOwner) return false;
  const command = explicitReportBookmarkCommand(draftOwner.draft);
  if (!command) return false;
  const { namedDaily } = command;
  if (store.photoDrafts.get(id).status !== 'empty') return false;
  const session = currentReportBookmarkOwner(owner);
  if (!session || session.busy || session.preparingSend) return true;
  const lease = store.savedReportLease(id);
  const selected = namedDaily ? candidates(session) : [];
  const adjacent = namedDaily ? undefined : latestReportArtifact(store, id);
  const possibility =
    !namedDaily &&
    !adjacent &&
    latestConversationPossibilityArtifact(store, id);
  const capture = captureReportBookmarkOwner({
    store,
    sessionId: id,
    current: owner.current,
    // Another screen or app changes neither the request nor the report the
    // person chose, so it never retires the request.
    sent: true,
  });
  const save = async (target: {
    readonly artifactId: string;
    readonly kind?: 'daily-report' | 'conversation-possibility';
  }) => {
    // The command chose this report when it was sent, and the writer proves the
    // stored original. What the person writes or attaches next changes neither.
    const { current } = capture;
    const told = (saved = false) =>
      tellReportBookmark(
        target.kind === 'conversation-possibility'
          ? 'conversation_disease_possibilities'
          : 'report',
        { artifactId: target.artifactId, sessionId: lease!.id },
        saved,
      );
    // A requested save may finish behind the app, but never on a locked device.
    const protection = conversationExecutionNative();
    let lost = false;
    const stop = protection?.subscribe?.(event => {
      if (event.kind === 'protectedData' && !event.available) lost = true;
    });
    const mayWrite = () => !lost && capture.mayWrite();
    const confirmProtected = async () =>
      mayWrite() &&
      (await protection?.protectedDataAvailable()) === true &&
      mayWrite();
    if (!lease || !current()) {
      stop?.();
      capture.close();
      if (lease && capture.stored()) await told().catch(() => undefined);
      return;
    }
    try {
      if (!(await confirmProtected())) {
        if (capture.stored()) await told();
        return;
      }
      const bookmarks = await openSavedGeneratedReportReferences();
      // The writer asks again before it commits, so a lock in between rolls
      // the link back.
      const parameters = {
        artifactId: target.artifactId,
        lease,
        current: mayWrite,
        confirmProtected,
      };
      const saved =
        target.kind === 'daily-report'
          ? await bookmarks.bookmarkDailyReport(parameters)
          : target.kind === 'conversation-possibility'
            ? await bookmarks.bookmarkConversationPossibility(parameters)
            : await bookmarks.bookmarkHealthSummary(parameters);
      // A committed link gets its line whatever has changed since.
      if (!capture.stored()) return;
      if (saved) capture.clearCommand();
      // The save is settled, so a line that fails to write never denies it.
      await told(saved).catch(() => undefined);
    } catch {
      if (capture.stored()) await told().catch(() => undefined);
    } finally {
      stop?.();
      capture.close();
    }
  };
  const saveDaily = (target: DailyTarget) =>
    save({ ...target, kind: 'daily-report' });
  if (adjacent) save(adjacent);
  else if (possibility)
    save({ artifactId: possibility, kind: 'conversation-possibility' });
  else if (selected.length === 1 && selected[0]) saveDaily(selected[0]);
  else if (selected.length > 1 && selected.length <= 4)
    Alert.alert(
      t('savedMemory.generatedReportDaily'),
      t('savedMemory.pickGeneratedReport'),
      [
        ...selected.map(target => ({
          text: target.date,
          onPress: () => {
            saveDaily(target);
          },
        })),
        {
          text: t('savedMemory.close'),
          style: 'cancel',
          onPress: capture.close,
        },
      ],
      { onDismiss: capture.close },
    );
  else {
    capture.close();
    Alert.alert(t('savedMemory.generatedReportUnavailable'));
  }
  return true;
}
