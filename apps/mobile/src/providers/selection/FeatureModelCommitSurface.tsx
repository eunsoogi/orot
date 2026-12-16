import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { NavigationRouteAction } from '../../navigation/useNavigationPrimaryAction';
import { NavigationPrimaryActionContext } from '../../navigation/useNavigationPrimaryAction';
import { useNavigationRouteActions } from '../../navigation/useNavigationRouteActions';
import { NavigationCommitControls } from '../../navigation/NavigationCommitControls';

type Commit = Readonly<{
  id?: string;
  label: string;
  testID: string;
  blocked: boolean;
  busy: boolean;
  reason?: string | null;
  onSave: () => void | Promise<unknown>;
}>;

type Registration = { readonly token: symbol; readonly action: Commit };
type Publish = (entry: Registration) => () => void;
const Host = createContext<Publish | null>(null);
const Visible = createContext<Commit | undefined>(undefined);

/** Compact feature settings own one measured-in-flow commit surface, outside
 * scrolling and independent of native navigation dock capacity. */
export function FeatureModelCommitHost({
  children,
}: {
  readonly children: ReactNode;
}) {
  const [entry, setEntry] = useState<Registration>();
  const publish = useCallback<Publish>(next => {
    setEntry(next);
    return () =>
      setEntry(current =>
        current?.token === next.token ? undefined : current,
      );
  }, []);
  return (
    <Host.Provider value={publish}>
      <Visible.Provider value={entry?.action}>{children}</Visible.Provider>
    </Host.Provider>
  );
}

export function useFeatureModelCommit(action: Commit | undefined) {
  const publish = useContext(Host);
  const routeHost = useContext(NavigationPrimaryActionContext);
  const actions: NavigationRouteAction[] = action
    ? [
        {
          id: action.id ?? action.testID,
          label: action.label,
          accessibilityLabel: action.label,
          testID: action.testID,
          systemImageName: 'checkmark',
          navigationPriority: 'primary',
          disabled: action.blocked || action.busy,
          busy: action.busy,
          directCommit: { kind: 'save', reason: action.reason },
          onPress: action.onSave,
        },
      ]
    : [];
  useNavigationRouteActions(actions, Boolean(publish && routeHost && action));
  const current = useRef(action);
  current.current = action;
  const { label, testID, blocked, busy, reason } = action ?? {};
  useLayoutEffect(() => {
    if (!publish || routeHost || !label || !testID) return;
    let alive = true;
    const retire = publish({
      token: Symbol(testID),
      action: {
        label,
        testID,
        blocked: Boolean(blocked),
        busy: Boolean(busy),
        reason,
        onSave: () => {
          const next = current.current;
          if (alive && next && !next.blocked && !next.busy)
            return next.onSave();
        },
      },
    });
    return () => {
      alive = false;
      retire();
    };
  }, [publish, routeHost, label, testID, blocked, busy, reason]);
  return publish !== null;
}

export function FeatureModelCommitSurface() {
  const action = useContext(Visible);
  if (!action) return null;
  return (
    <NavigationCommitControls
      reason={action.reason}
      save={{
        label: action.label,
        testID: action.testID,
        disabled: action.blocked,
        busy: action.busy,
        onPress: action.onSave,
      }}
    />
  );
}
