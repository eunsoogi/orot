import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { subscribeConversationChanges } from '../storage/conversationChangeEvents';
import { subscribeChangedItems } from './changedItemEvents';
import type { ConversationChange } from '../storage/conversationChangeLines';

type ShownChanges = {
  readonly lines: ReadonlyMap<string, readonly ConversationChange[]>;
};
const ShownChangesContext = createContext<ShownChanges | null>(null);

/** Lines of an answer that left the screen are drawn from the store again. */
const linesOnScreen = (
  shown: ShownChanges['lines'],
  requestIds: readonly string[],
): ShownChanges['lines'] => {
  const left = [...shown].filter(([requestId]) =>
    requestIds.includes(requestId),
  );
  return left.length === shown.size ? shown : new Map(left);
};

export const useShownChanges = () => useContext(ShownChangesContext);

/** The store loads with the first shown answer, not with this module. */
const openChanges = async () => {
  const { openLocalAgentMemoryDatabase } =
    require('../storage/secureDatabase') as typeof import('../storage/secureDatabase');
  const lines =
    require('../storage/conversationChangeLines') as typeof import('../storage/conversationChangeLines');
  return { database: await openLocalAgentMemoryDatabase(), ...lines };
};

/** Reads the status lines of the shown answers from the store, all in one query.
 * Nothing is kept with the messages, so a line is the same after the screen was
 * left, locked or opened again. A failed read leaves what is shown. */
export function ConversationChangesProvider({
  requestIds,
  children,
}: {
  readonly requestIds: readonly string[];
  readonly children: ReactNode;
}) {
  const key = JSON.stringify(requestIds);
  const [lines, setLines] = useState<ShownChanges['lines']>(new Map());
  const latest = useRef(0);
  const read = useCallback(async () => {
    const ids = JSON.parse(key) as string[];
    const reading = ++latest.current;
    setLines(shown => linesOnScreen(shown, ids));
    if (!ids.length) return;
    try {
      const { database, readConversationChanges } = await openChanges();
      const found = await readConversationChanges(database, ids);
      if (reading === latest.current) setLines(found);
    } catch {
      // The device protects its data, or the app has not made this table yet.
    }
  }, [key]);
  useEffect(() => {
    const reads = latest;
    const shown = new Set(JSON.parse(key) as string[]);
    read().catch(() => undefined);
    const changed = subscribeConversationChanges(requestId => {
      if (shown.has(requestId)) read().catch(() => undefined);
    });
    // The lines follow what the person changes by hand on another screen, and
    // what is shown stays until the new lines are read.
    const items = subscribeChangedItems(() => {
      read().catch(() => undefined);
    });
    // Coming back can follow a failed read.
    const app = subscribeToAppStateChanges(state => {
      if (state === 'active') read().catch(() => undefined);
    });
    return () => {
      reads.current++;
      changed();
      items();
      app.remove();
    };
  }, [key, read]);
  const value = useMemo(() => ({ lines }), [lines]);
  return (
    <ShownChangesContext.Provider value={value}>
      {children}
    </ShownChangesContext.Provider>
  );
}
