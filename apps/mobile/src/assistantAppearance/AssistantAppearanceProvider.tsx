import { StartupOverviewCanonicalEntry } from '../appEntry/StartupOverviewCanonicalEntry';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ComponentType, ReactNode } from 'react';
import type { SqlDatabase } from '@orot/storage';
import { StartupRecoveryScreen } from '../appEntry/StartupRecoveryScreen';
import { StartupLoadingScreen } from '../appEntry/StartupLoadingScreen';
import { StartupStoredDataRecoveryScreen } from '../appEntry/StartupStoredDataRecoveryScreen';
import { availableStoredDataRestore } from '../appEntry/storedDataRestore';
import {
  storedDataRecovery,
  type StoredDataRecovery,
} from '../storage/storedDataRecovery';
import { t } from '../i18n';
import { appearanceStore } from './appearanceStore';
import { awaitProtectedForeground } from './appearanceLoadProtection';
import { observeAppearanceLoadAttempt } from './appearanceLoadAttempt';
import type { AssistantAppearance } from './appearance';
import { AppearanceEditor } from './AppearanceEditor';
import { FirstRunOnboarding } from '../onboarding/FirstRunOnboarding';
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
  (
    source: '../storage/freshLocalStorage',
  ): typeof import('../storage/freshLocalStorage');
};
type State =
  | { status: 'loading' | 'unconfigured' }
  | { status: 'error'; code: string; recovery?: StoredDataRecovery }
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
  const refusalResumeRef = useRef(false);
  useEffect(() => {
    let current = true;
    let preparedOwner: SqlDatabase | undefined;
    const waiting = new AbortController();
    const attempt = observeAppearanceLoadAttempt(refusalResumeRef.current);
    refusalResumeRef.current = false;
    appearanceStore
      .load(owner => {
        if (current) preparedOwner = owner;
      })
      .then(value => {
        attempt.dispose();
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
      .catch(async error => {
        // An unmounted or superseded provider neither queries protection
        // nor reports diagnostics for a read that settles late.
        if (!current) return;
        const outcome = await attempt.settle(error);
        attempt.dispose();
        if (!current) return;
        if (outcome === 'failed') {
          setState({
            status: 'error',
            code: attempt.failureCode(error),
            recovery: storedDataRecovery(error),
          });
          return;
        }
        // Launched or interrupted while locked or out of the foreground: keep
        // the loading screen and start one new read once iOS reports the app
        // active with protected data available. Stored data is untouched.
        await awaitProtectedForeground(waiting.signal);
        if (!current) return;
        refusalResumeRef.current = outcome === 'resume-on-refusal';
        setRevision(value => value + 1);
      });
    return () => {
      current = false;
      // Release the lifecycle, protection and migration observers even when
      // the read is still in flight.
      attempt.dispose();
      waiting.abort();
    };
  }, [revision]);
  const [startupOverview] = useState(createStartupOverviewHandoff);
  const ready = state.status === 'configured';
  useEffect(() => () => startupOverview.dispose(), [startupOverview]);
  useLayoutEffect(() => {
    if (!ready || revision !== 0 || !startupOwner) return;
    // Offer the projection to the first route effect without a splash timer.
    startupOverview.prepare((now, controller) => {
      const storage = require('../storage/secureDatabase');
      const {
        prepareStartupOverviewProjection,
      } = require('../storage/startupOverviewProjection');
      return prepareStartupOverviewProjection(
        storage,
        startupOwner,
        now,
        controller,
      );
    });
    // Explicit entry can win without ever claiming the speculative projection.
    const expiration = setTimeout(startupOverview.expireUnclaimed, 0);
    return () => clearTimeout(expiration);
  }, [ready, revision, startupOverview, startupOwner]);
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
  if (state.status === 'loading') return <StartupLoadingScreen />;
  const reload = () => {
    setState({ status: 'loading' });
    setRevision(value => value + 1);
  };
  if (state.status === 'error' && state.recovery)
    return (
      <StartupStoredDataRecoveryScreen
        reason={state.recovery}
        code={state.code}
        onCheckAgain={reload}
        restore={availableStoredDataRestore()}
        onStartFresh={async () => {
          // Only the person's confirmed choice reaches this; the key stays.
          await require('../storage/freshLocalStorage').permitFreshLocalStorage();
          reload();
        }}
      />
    );
  if (state.status === 'error')
    return (
      <StartupRecoveryScreen
        message={t('assistantAppearance.loadError')}
        code={state.code}
        onRetry={reload}
      />
    );
  // Errors and recovery returned above, so onboarding never sees a failed read.
  return (
    <Context.Provider value={appearance}>
      <FirstRunOnboarding
        needsAppearance={!ready}
        onAppearanceSaved={value => {
          readyRef.current = true;
          setLastConfigured(value);
          setState({ status: 'configured', value });
        }}
      >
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
      </FirstRunOnboarding>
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
