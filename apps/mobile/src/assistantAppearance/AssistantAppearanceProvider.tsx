import { StartupOverviewCanonicalEntry } from '../appEntry/StartupOverviewCanonicalEntry';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ComponentType, ReactNode } from 'react';
import type { SqlDatabase } from '@orot/storage';
import { StartupRecoveryScreen } from '../appEntry/StartupRecoveryScreen';
import { StartupLoadingScreen } from '../appEntry/StartupLoadingScreen';
import { useStartupMinimumDisplay } from '../appEntry/useStartupMinimumDisplay';
import { appearanceStore } from './appearanceStore';
import type { AssistantAppearance } from './appearance';
import { AppearanceEditor } from './AppearanceEditor';
import {
  createStartupOverviewHandoff,
  StartupOverviewContext,
} from '../routes/overview/startupOverviewHandoff';

declare const require: {
  (
    source: '../storage/secureDatabase',
  ): typeof import('../storage/secureDatabase');
  (
    source: '../storage/startupOverviewProjection',
  ): typeof import('../storage/startupOverviewProjection');
};

type State =
  | { status: 'loading' | 'error' | 'unconfigured' }
  | { status: 'configured'; value: AssistantAppearance };
type ContextValue = {
  value: AssistantAppearance;
  ready: boolean;
  canEnter: () => boolean;
  edit: () => void;
};
const Context = createContext<ContextValue | null>(null);
export const useAssistantAppearance = () => useContext(Context);

export function withAssistantAppearance<P extends object>(
  Component: ComponentType<P>,
) {
  return function AppearanceEntry(props: P) {
    return (
      <AssistantAppearanceProvider holdForInitialOverview>
        <Component {...props} />
      </AssistantAppearanceProvider>
    );
  };
}

/** No normal route or notification drain mounts until the encrypted preference is resolved. */
export function AssistantAppearanceProvider({
  children,
  holdForInitialOverview = false,
}: {
  children: ReactNode;
  holdForInitialOverview?: boolean;
}) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [editing, setEditing] = useState(false);
  const readyRef = useRef(false);
  const [startupOwner, setStartupOwner] = useState<SqlDatabase>();
  const [lastConfigured, setLastConfigured] =
    useState<AssistantAppearance | null>(null);
  const [revision, setRevision] = useState(0);
  // Only the initial committed splash has a minimum; a failure is shown
  // immediately and a user-initiated retry reuses the normal loading gate.
  const holdingStartup = useStartupMinimumDisplay(
    revision === 0 && state.status !== 'error',
  );
  useEffect(() => {
    let current = true;
    let preparedOwner: SqlDatabase | undefined;
    appearanceStore
      .load(owner => {
        if (current) preparedOwner = owner;
      })
      .then(value => {
        if (current) {
          if (value && preparedOwner)
            setStartupOwner(previous => previous ?? preparedOwner);
          readyRef.current = value != null;
          setLastConfigured(value);
          setState(
            value
              ? { status: 'configured', value }
              : { status: 'unconfigured' },
          );
        }
      })
      .catch(() => {
        if (current) setState({ status: 'error' });
      });
    return () => {
      current = false;
    };
  }, [revision]);
  const [startupOverview] = useState(createStartupOverviewHandoff);
  const ready = state.status === 'configured';
  useEffect(() => () => startupOverview.dispose(), [startupOverview]);
  useEffect(() => {
    if (!ready || revision !== 0) return;
    if (holdingStartup) {
      const owner = startupOwner;
      if (!owner) return;
      startupOverview.prepare((now, controller) => {
        // The secure store is already initialized for this exact owner. Lazy
        // imports here keep startup recovery and first-run flows independent.
        const storage = require('../storage/secureDatabase');
        const {
          prepareStartupOverviewProjection,
        } = require('../storage/startupOverviewProjection');
        return prepareStartupOverviewProjection(
          storage,
          owner,
          now,
          controller,
        );
      });
      return;
    }
    // Initial visible effects can adopt the pending job before the next tick.
    // Later tab visits or deep-link destinations receive no speculative cache.
    const expiration = setTimeout(startupOverview.expireUnclaimed, 0);
    return () => clearTimeout(expiration);
  }, [ready, revision, holdingStartup, startupOverview, startupOwner]);
  const visibleValue =
    state.status === 'configured' ? state.value : lastConfigured;
  const canEnter = useCallback(() => readyRef.current, []);
  const edit = useCallback(() => setEditing(true), []);
  // Editor visibility is local UI state: do not republish the active appearance until it changes.
  const appearance = useMemo<ContextValue | null>(
    () =>
      visibleValue ? { value: visibleValue, ready, canEnter, edit } : null,
    [visibleValue, ready, canEnter, edit],
  );
  const reportOwner = useMemo(() => {
    // The prepared owner is latched on first successful configured load.
    // Appearance edits must never swap the mounted application's ancestors;
    // the exact live database predicate independently retires the receipt.
    const database = startupOwner;
    if (!holdForInitialOverview || !database) return;
    return {
      database,
      isCurrentDatabase: (candidate: SqlDatabase) =>
        candidate === database &&
        require('../storage/secureDatabase').isCurrentLocalAgentMemoryDatabase(
          candidate,
        ),
    };
  }, [holdForInitialOverview, startupOwner]);
  if (state.status === 'loading' || holdingStartup)
    return <StartupLoadingScreen />;
  if (state.status === 'error')
    return (
      <StartupRecoveryScreen
        onRetry={() => {
          setState({ status: 'loading' });
          setRevision(value => value + 1);
        }}
      />
    );
  return (
    <Context.Provider value={appearance}>
      {visibleValue ? (
        <StartupOverviewContext.Provider value={startupOverview}>
          {reportOwner ? (
            <StartupOverviewCanonicalEntry reportOwner={reportOwner}>
              {children}
            </StartupOverviewCanonicalEntry>
          ) : (
            children
          )}
        </StartupOverviewContext.Provider>
      ) : null}
      {!ready ? (
        <AppearanceEditor
          onSave={value => {
            readyRef.current = true;
            setLastConfigured(value);
            setState({ status: 'configured', value });
          }}
        />
      ) : null}
      {state.status === 'configured' && editing ? (
        <AppearanceEditor
          initial={state.value}
          onCancel={() => setEditing(false)}
          onSave={value => {
            setLastConfigured(value);
            setState({ status: 'configured', value });
            setEditing(false);
          }}
        />
      ) : null}
    </Context.Provider>
  );
}
