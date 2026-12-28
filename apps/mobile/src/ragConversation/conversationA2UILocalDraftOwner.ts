import {
  visibleSavedHistoryDisplay,
  type SavedHistoryDisplayRow,
} from './conversationSavedHistoryDisplay';
import { createConversationA2UIModalArbiter } from './conversationA2UIModalArbiter';
import {
  captureReportBookmarkOwner,
  type ReportBookmarkVisibility,
} from './reportBookmarkOwnership';
import {
  createContext,
  useCallback,
  useMemo,
  useSyncExternalStore,
} from 'react';
import { AppState } from 'react-native';
import type { ConversationA2UINode } from './conversationA2UI';
import {
  scopedA2UIConversationAction,
  type ConversationA2UIScopedActionPayload,
} from './conversationA2UIScopedAction';
import type { ConversationScreenProps } from './ConversationScreenProps';
import type { ConversationSessions } from './conversationSessions';
import { entryIntentSender } from './entryIntentSender';

interface Owner {
  readonly canAct?: () => boolean;
  readonly surface: (root: ConversationA2UINode) => string | undefined;
  readonly subscribe: (listener: () => void) => () => void;
  readonly dispatchAction?: (
    root: ConversationA2UINode,
    payload: ConversationA2UIScopedActionPayload,
  ) => boolean;
  readonly hasArchive?: (
    root: ConversationA2UINode,
    lease: { id: string; version: number },
  ) => boolean;
  readonly beginArchive?: (
    root: ConversationA2UINode,
    lease: { id: string; version: number },
    mounted: () => boolean,
    onLost: () => void,
  ) =>
    | { controller: AbortController; current: () => boolean; close: () => void }
    | undefined;
}

export const ConversationA2UILocalDraftOwner = createContext<Owner | undefined>(
  undefined,
);

const ownsLayout = (row: SavedHistoryDisplayRow, root: ConversationA2UINode) =>
  row.kind === 'answer' && row.archivedA2UIPresentation === root;

/** Resolve the stamp from live owning session state, not a render snapshot
 * and never the model's fixed draft stamp. Closing/replacing a session or
 * starting another request must invalidate already queued native callbacks. */
export function useConversationA2UILocalDraftOwner(
  store: ConversationSessions,
  sessionId: number,
  [ownsPresentation, archiveVisibility]: readonly [
    (() => boolean) | undefined,
    ReportBookmarkVisibility | undefined,
  ] = [undefined, undefined],
  onSend?: ConversationScreenProps['onSend'],
) {
  return useMemo<Owner>(() => {
    const sheets = createConversationA2UIModalArbiter();
    const hasArchive: NonNullable<Owner['hasArchive']> = (root, lease) => {
      const active = store.savedReportLease(sessionId);
      const session = store
        .getSnapshot()
        .sessions.find(item => item.id === sessionId);
      const saved = session && visibleSavedHistoryDisplay(session);
      return (
        ownsPresentation?.() === true &&
        (archiveVisibility?.routeOwnsDraft ?? archiveVisibility)?.() === true &&
        archiveVisibility?.route?.isCurrent() === true &&
        !!session &&
        !session.busy &&
        !session.preparingSend &&
        !!saved &&
        (active?.id === lease.id && active.version === lease.version
          ? saved.some(({ row }) => ownsLayout(row, root))
          : // A layout of an earlier conversation keeps its own lease.
            !!session.joinedHistory?.some(
              ({ entry }) =>
                entry.kind === 'turn' &&
                entry.earlier &&
                entry.conversation.id === lease.id &&
                entry.conversation.version === lease.version &&
                ownsLayout(entry.row, root),
            ))
      );
    };
    const resolveSurface = (root: ConversationA2UINode) => {
      if (ownsPresentation?.() === false || !store.ownsActiveSession(sessionId))
        return undefined;
      const session = store
        .getSnapshot()
        .sessions.find(item => item.id === sessionId);
      if (
        !session ||
        session.quarantined ||
        session.restoring ||
        session.busy ||
        session.pendingMessage ||
        session.leaseRefreshRequired
      )
        return undefined;
      const last = session.messages.at(-1);
      if (last?.role !== 'assistant' || last.a2uiPresentation !== root)
        return undefined;
      return `orot:${sessionId}:${last.id}`;
    };
    return {
      hasArchive,
      canAct: () =>
        AppState.currentState === 'active' && archiveVisibility?.() !== false,
      dispatchAction: onSend
        ? (root, payload) => {
            const expected = resolveSurface(root);
            const session = store
              .getSnapshot()
              .sessions.find(item => item.id === sessionId);
            const prompt = payload.label.trim();
            if (
              AppState.currentState !== 'active' ||
              !expected ||
              !session ||
              session.preparingSend ||
              archiveVisibility?.() === false ||
              payload.action.version !== '1.0' ||
              payload.action.action.name !== scopedA2UIConversationAction ||
              payload.action.action.surfaceId !== expected ||
              !prompt ||
              prompt.length > 96
            )
              return false;
            store
              .sendPrompt(
                sessionId,
                prompt,
                entryIntentSender(store, sessionId, onSend, 'composer'),
              )
              .catch(() => {});
            return true;
          }
        : undefined,
      beginArchive(root, lease, mounted, onLost) {
        const current = () => hasArchive(root, lease);
        if (
          AppState.currentState !== 'active' ||
          !archiveVisibility?.() ||
          !current()
        )
          return;
        const controller = sheets.acquire();
        if (!controller) return;
        const owner = captureReportBookmarkOwner({
          store,
          sessionId,
          current: Object.assign(current, {
            route: archiveVisibility?.route,
            routeOwnsDraft: current,
            subscribeRoot: archiveVisibility?.subscribeRoot,
          }),
          mounted,
          allowDraftChanges: true,
          parkDisplay: current,
          onLost: () => {
            sheets.release(controller);
            onLost();
          },
        });
        const close = () => {
          sheets.release(controller);
          owner.close();
        };
        const valid = () =>
          sheets.owns(controller) && current() && owner.current();
        if (!valid()) {
          close();
          return;
        }
        return { controller, close, current: valid };
      },
      surface: resolveSurface,
      subscribe(listener) {
        const stop = store.subscribe(listener);
        const route = archiveVisibility?.route?.subscribe(listener);
        const root = archiveVisibility?.subscribeRoot?.(listener);
        return () => {
          stop();
          route?.();
          root?.();
        };
      },
    };
  }, [archiveVisibility, onSend, ownsPresentation, sessionId, store]);
}

const subscribeIdle = () => () => {};

/** The answer may publish before the turn clears busy. This primitive selector
 * observes admission even when the answer body and owner context are memoized. */
export function useOwnedConversationA2UIStamp(
  owner: Owner | undefined,
  root: ConversationA2UINode | undefined,
  enabled: boolean,
) {
  const read = useCallback(
    () => (enabled && root ? owner?.surface(root) : undefined),
    [enabled, owner, root],
  );
  return useSyncExternalStore(
    enabled && owner ? owner.subscribe : subscribeIdle,
    read,
  );
}
