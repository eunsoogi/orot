import {
  prependSavedHistoryDisplay,
  type ReadSavedHistoryDisplay,
} from './conversationSavedHistoryDisplay';
import {
  currentJoinedCards,
  currentJoinedRows,
  earlierConversations,
  prependJoinedHistory,
  withoutConversations,
  type JoinedHistoryPage,
  type ReadJoinedHistory,
} from './joinedHistoryDisplay';
import type { ConversationHistoryReaderOwner } from './conversationHistoryPage';
import type { ConversationSession } from './conversationSessionTypes';

export type ReadPresentationLease = (
  localId: number,
) => { readonly id: string; readonly version: number } | null | undefined;

/** Use the existing page flight/abort owner and settle against its exact attached durable lease. */
async function loadOwnedSavedHistoryDisplay(input: {
  id: number;
  read: ReadSavedHistoryDisplay;
  readJoined?: ReadJoinedHistory;
  lease?: ReadPresentationLease;
  owner: ConversationHistoryReaderOwner;
  signal: AbortSignal;
  current: () => boolean;
  find: (id: number) => ConversationSession | undefined;
  update: (id: number, change: Partial<ConversationSession>) => void;
  nextId: () => number;
}) {
  const { id, owner, signal } = input;
  const initialLease = input.lease?.(id);
  if (!initialLease || initialLease.id !== owner.durableId)
    throw new Error('Conversation is unavailable.');
  const lease = { ...initialLease };
  const sessionIfCurrent = () => {
    if (!input.current()) return undefined;
    const currentLease = input.lease?.(id);
    const session = input.find(id);
    if (
      currentLease?.id !== lease.id ||
      currentLease.version !== lease.version ||
      !session ||
      owner.displayAdmission?.() === false ||
      session.quarantined
    )
      throw new Error('Conversation restoration was cancelled.');
    return session;
  };
  if (!sessionIfCurrent()) return;
  const joined = await readJoinedPage(input, lease);
  const page = joined
    ? undefined
    : await input.read(lease.id, lease.version, signal, owner.cursor);
  // Source-free storage work can finish away; publication waits for the
  // original root owner to prove the same authority after returning.
  const assertAdmitted = owner.initialAdmission
    ? await owner.initialAdmission.wait(signal)
    : undefined;
  const session = sessionIfCurrent();
  if (!session) return;
  assertAdmitted?.();
  if (page?.nextCursor && page.nextCursor.version !== lease.version)
    throw new Error('Conversation changed during restoration.');
  const initial = !owner.initialized;
  const joinedHistory =
    joined &&
    prependJoinedHistory(
      joined.entries,
      initial ? [] : (session.joinedHistory ?? []),
      input.nextId,
    );
  const taskCards = joined
    ? currentJoinedCards(joined.entries)
    : page!.taskCards;
  const savedHistoryDisplay = joinedHistory
    ? currentJoinedRows(joinedHistory)
    : prependSavedHistoryDisplay(
        page!.rows,
        initial ? [] : (session.savedHistoryDisplay ?? []),
        input.nextId,
      );
  owner.joinedCursor = joined?.nextCursor ?? undefined;
  owner.cursor = page?.nextCursor ?? undefined;
  owner.exhausted = (joined ?? page)!.nextCursor === null;
  owner.initialized = true;
  input.update(id, {
    savedHistoryDisplay,
    joinedHistory,
    ...(taskCards?.length
      ? {
          taskCards: [
            ...taskCards.filter(
              card =>
                !session.taskCards?.some(existing => existing.id === card.id),
            ),
            ...(session.taskCards ?? []),
          ],
        }
      : {}),
    historyHasMore: !owner.exhausted,
    historyLoading: false,
    historyLoadFailed: false,
    ...(initial
      ? {
          restoring: false,
          restoreFailed: false,
          // The notice about an unsent message outlives the first read.
          ...(input.find(id)?.errorSurface ? {} : { error: '' }),
        }
      : {}),
  });
  watchEarlierConversations(input, joined?.watch);
}

/** A conversation that is hidden or deleted leaves the screen with its rows.
 * Nothing else that is shown changes. */
function watchEarlierConversations(
  input: Pick<
    Parameters<typeof loadOwnedSavedHistoryDisplay>[0],
    'id' | 'owner' | 'find' | 'update'
  >,
  watch: JoinedHistoryPage['watch'],
) {
  const { id, owner, find, update } = input;
  owner.watch?.abort();
  const shown = earlierConversations(find(id)?.joinedHistory ?? []);
  if (!watch || !shown.length) return;
  const controller = new AbortController();
  owner.watch = controller;
  watch(shown, controller.signal, gone => {
    const joinedHistory = !controller.signal.aborted && find(id)?.joinedHistory;
    if (!joinedHistory) return;
    update(id, { joinedHistory: withoutConversations(joinedHistory, gone) });
    watchEarlierConversations(input, watch);
  });
}

/** The current conversation continues into every earlier one. Another attached
 * conversation is read on its own, because rows newer than its own would
 * otherwise appear in it. */
async function readJoinedPage(
  {
    readJoined,
    owner,
    signal,
  }: Pick<
    Parameters<typeof loadOwnedSavedHistoryDisplay>[0],
    'readJoined' | 'owner' | 'signal'
  >,
  lease: { readonly id: string; readonly version: number },
): Promise<JoinedHistoryPage | undefined> {
  if (!readJoined || owner.cursor) return undefined;
  const page = await readJoined(signal, owner.joinedCursor, lease.id);
  const changed = page.entries.some(
    entry =>
      entry.kind !== 'unreadable' &&
      entry.conversation.id === lease.id &&
      entry.conversation.version !== lease.version,
  );
  const current = page.currentId === undefined || page.currentId === lease.id;
  if (current && !changed) return page;
  // The loaded pages belong to one reading; a different one starts over.
  if (changed || owner.joinedCursor)
    throw new Error('Conversation changed during restoration.');
  return undefined;
}

export function createOwnedSavedHistoryDisplay(input: {
  readPresentation?: ReadSavedHistoryDisplay;
  readJoined?: ReadJoinedHistory;
  presentationLease?: ReadPresentationLease;
  find: Parameters<typeof loadOwnedSavedHistoryDisplay>[0]['find'];
  update: Parameters<typeof loadOwnedSavedHistoryDisplay>[0]['update'];
}) {
  const read = input.readPresentation;
  if (!read) return undefined;
  let nextId = 0;
  return {
    load(
      id: number,
      owner: ConversationHistoryReaderOwner,
      signal: AbortSignal,
      current: () => boolean,
    ) {
      return loadOwnedSavedHistoryDisplay({
        ...input,
        id,
        owner,
        signal,
        current,
        read,
        lease: input.presentationLease,
        nextId: () => --nextId,
      }).finally(() => {
        if (current()) {
          owner.displayAdmission = undefined;
          owner.initialAdmission = undefined;
        }
      });
    },
    invalidate(owner: ConversationHistoryReaderOwner) {
      owner.controller?.abort();
      owner.watch?.abort();
      owner.controller = undefined;
      owner.flight = undefined;
      owner.initialized = false;
      owner.displayAdmission = undefined;
      owner.initialAdmission = undefined;
      owner.exhausted = false;
      owner.cursor = undefined;
      owner.joinedCursor = undefined;
    },
  };
}
