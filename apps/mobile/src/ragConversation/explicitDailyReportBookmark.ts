import { handleExplicitVisitQuestionsBookmark } from './explicitVisitQuestionsBookmark';
import {
  latestReportArtifact,
  latestConversationPossibilityArtifact,
  semanticReportBookmarkSender,
} from './semanticReportBookmarkSender';
import { openSavedGeneratedReportReferences } from '../memory/openSavedGeneratedReportReferences';
import { confirmHistorySave } from './confirmHistorySave';
import { dispatchConversationMessage } from './conversationVisitDispatch';
import { explicitReportBookmarkCommand } from './explicitReportBookmarkCommand';
import { Alert, AppState } from 'react-native';
import {
  captureReportBookmarkOwner,
  type ReportBookmarkVisibility,
} from './reportBookmarkOwnership';
import { t } from '../i18n';
import type { ConversationSessions } from './conversationSessions';
import { visibleSavedHistoryDisplay } from './conversationSavedHistoryDisplay';

type Owner = Readonly<{
  store: ConversationSessions;
  id: number;
  current?: ReportBookmarkVisibility;
}>;
type DailyTarget = Readonly<{
  artifactId: string;
  runId: string;
  date: string;
}>;

export function currentReportBookmarkOwner(owner: Owner) {
  const { sessions, activeId } = owner.store.getSnapshot();
  const session = sessions.find(row => row.id === owner.id);
  return AppState.currentState === 'active' &&
    (!owner.current || owner.current()) &&
    owner.id === activeId &&
    session &&
    !session.quarantined &&
    !session.restoring &&
    !session.modelSelectionPending &&
    !session.modelSelectionFailed &&
    !session.leaseRefreshRequired
    ? session
    : undefined;
}

function candidates(owner: Owner) {
  const session = currentReportBookmarkOwner(owner);
  const targets = new Map<string, DailyTarget>();
  if (!session) return [];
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

function matchesAdjacentReport(
  expected: { readonly artifactId: string; readonly kind?: 'daily-report' },
  actual: ReturnType<typeof latestReportArtifact>,
) {
  return (
    actual?.artifactId === expected.artifactId && actual?.kind === expected.kind
  );
}

/** Only an explicit, whole-message, local command is handled; never ask a model to find a bookmark.
 * The app saves the link itself whichever model is selected, so nothing is sent for the command. */
export function handleExplicitDailyReportBookmark(owner: Owner): boolean {
  const { store, id } = owner;
  const draftOwner = store.getSnapshot().sessions.find(row => row.id === id);
  if (!draftOwner) return false;
  const originalDraft = draftOwner.draft;
  const command = explicitReportBookmarkCommand(originalDraft);
  if (!command) return false;
  const { namedDaily } = command;
  if (store.photoDrafts.get(id).status !== 'empty') return false;
  const session = currentReportBookmarkOwner(owner);
  if (!session || session.busy || session.preparingSend) return true;
  const lease = store.savedReportLease(id);
  const selected = namedDaily ? candidates(owner) : [];
  const adjacent = namedDaily ? undefined : latestReportArtifact(store, id);
  const possibility =
    !namedDaily &&
    !adjacent &&
    latestConversationPossibilityArtifact(store, id);
  const notice = (
    kind: 'generatedReportSaved' | 'generatedReportUnavailable',
  ) =>
    Alert.alert(
      t(
        kind === 'generatedReportSaved'
          ? 'savedMemory.generatedReportSaved'
          : 'savedMemory.generatedReportUnavailable',
      ),
    );
  const confirmation = new AbortController();
  let asking = false;
  const capture = captureReportBookmarkOwner({
    store,
    sessionId: id,
    current: owner.current,
    // The question stays on screen while the app is away, so its buttons
    // still work after the return. Nothing is written in the meantime.
    parkDisplay: () => asking,
    onLost: () => confirmation.abort(),
  });
  const confirmDaily = async () => {
    asking = true;
    try {
      return await confirmHistorySave(
        t('savedMemory.generatedReportDaily'),
        confirmation.signal,
      );
    } finally {
      asking = false;
    }
  };
  const save = async (target: {
    readonly artifactId: string;
    readonly kind?: 'daily-report' | 'conversation-possibility';
    readonly runId?: string;
    /** The person already chose this report in the picker. */
    readonly picked?: true;
  }) => {
    const current = () => {
      const active = currentReportBookmarkOwner(owner);
      const now = store.savedReportLease(id);
      return Boolean(
        capture.current() &&
        lease &&
        now?.id === lease.id &&
        now.version === lease.version &&
        active &&
        !active.busy &&
        !active.preparingSend &&
        active.draft === originalDraft &&
        (target.runId
          ? candidates(owner).some(
              row =>
                row.runId === target.runId &&
                row.artifactId === target.artifactId,
            )
          : target.kind === 'conversation-possibility'
            ? latestConversationPossibilityArtifact(store, id) ===
              target.artifactId
            : matchesAdjacentReport(
                { artifactId: target.artifactId, kind: target.kind },
                latestReportArtifact(store, id),
              )),
      );
    };
    if (!lease || !current()) {
      capture.close();
      return;
    }
    try {
      if (
        target.kind === 'daily-report' &&
        !target.picked &&
        !(await confirmDaily())
      )
        return;
      // Leaving the report or changing the draft while the question was open
      // retires the save, so a late press writes nothing.
      if (!current()) return;
      const bookmarks = await openSavedGeneratedReportReferences();
      const parameters = { artifactId: target.artifactId, lease, current };
      const saved =
        target.kind === 'daily-report'
          ? await bookmarks.bookmarkDailyReport(parameters)
          : target.kind === 'conversation-possibility'
            ? await bookmarks.bookmarkConversationPossibility({
                ...parameters,
                confirmProtected: async () => current(),
              })
            : await bookmarks.bookmarkHealthSummary(parameters);
      if (!current()) return;
      if (saved) store.setDraft(id, '');
      notice(saved ? 'generatedReportSaved' : 'generatedReportUnavailable');
    } catch {
      if (current()) notice('generatedReportUnavailable');
    } finally {
      capture.close();
    }
  };
  const saveDaily = (target: DailyTarget, picked?: true) =>
    save({ ...target, kind: 'daily-report', picked });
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
            saveDaily(target, true);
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
    notice('generatedReportUnavailable');
  }
  return true;
}

/** The regular composer retains its existing route and provider dispatch. */
export function composerSendWithReportBookmark(
  store: Parameters<typeof dispatchConversationMessage>[0],
  id: Parameters<typeof dispatchConversationMessage>[1],
  current: Owner['current'],
  send: Parameters<typeof dispatchConversationMessage>[2],
  prepare: Parameters<typeof dispatchConversationMessage>[3],
) {
  return () => {
    if (current && !current()) return;
    const owner = { store, id, current };
    if (
      handleExplicitVisitQuestionsBookmark(owner, () =>
        currentReportBookmarkOwner(owner),
      ) ||
      handleExplicitDailyReportBookmark(owner)
    )
      return;
    const bound = semanticReportBookmarkSender(store, id, current, send);
    return dispatchConversationMessage(
      store,
      id,
      bound.send,
      prepare,
      current,
    ).finally(bound.close);
  };
}
