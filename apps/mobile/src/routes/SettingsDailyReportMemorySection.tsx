import { useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  observeDailyMemoryActionProtectionLoss,
  guardDailyMemoryWriteProof,
  useDailyMemoryActionIntent,
} from './useDailyMemoryActionIntent';
import {
  openDailyMemoryReferences,
  readDailyMemorySettingsPresentation,
  type DailyMemorySettingsStorage,
} from './readDailyMemorySettingsPresentation';
import { t } from '../i18n';
import { subscribeLocalDataClear } from '../storage/localDataClearEvents';
import { SettingsMemoryControl } from './SettingsMemoryControl';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
type State =
  | { kind: 'loading' | 'error' }
  | { kind: 'ready' | 'writing' | 'view-only'; enabled: boolean }
  | { kind: 'write-error'; enabled: boolean }
  | { kind: 'unverified-disable'; enabled: true };
/** This local control is independent of ordinary preference memory and provider consent. */
export function SettingsDailyReportMemorySection({
  ownership,
}: {
  readonly ownership?: NavigationRouteOwnership;
}) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const { intent, publishAction, consumeAction } = useDailyMemoryActionIntent();
  const scope = useRef<{
    current: () => boolean;
    store?: DailyMemorySettingsStorage;
    confirmWrite?: () => Promise<boolean>;
    pending?: object;
    refresh: () => void;
    armAction: () => void;
    retireProtection: () => void;
  } | null>(null);
  useLayoutEffect(() => {
    if (!ownership) return;
    let active = false;
    let routeCurrent = false;
    let hasSnapshot = false;
    let writerSnapshot = false;
    let revision = 0;
    let reading: number | undefined;
    const owner: NonNullable<typeof scope.current> = {
      current: () =>
        scope.current === owner &&
        active &&
        ownership.isCurrent() &&
        AppState.currentState === 'active',
      armAction: () => publishAction(writerSnapshot && owner.current()),
      retireProtection() {
        writerSnapshot = false;
        owner.confirmWrite = undefined;
        const interrupted = reading !== undefined || !!owner.pending;
        retire();
        if (interrupted && owner.current()) setState({ kind: 'error' });
      },
      async refresh() {
        if (
          !owner.current() ||
          owner.pending ||
          hasSnapshot ||
          reading !== undefined
        )
          return;
        publishAction(false);
        const requested = ++revision;
        reading = requested;
        const current = () => owner.current() && revision === requested;
        setState({ kind: 'loading' });
        try {
          const result = await readDailyMemorySettingsPresentation(current);
          if (!result || !result.current()) return;
          const { store, snapshot, confirmProtection } = result;
          writerSnapshot = snapshot.presentationVerified !== true;
          owner.store = writerSnapshot ? store : undefined;
          owner.confirmWrite = writerSnapshot ? confirmProtection : undefined;
          owner.armAction();
          hasSnapshot = true;
          setState({
            kind: writerSnapshot ? 'ready' : 'view-only',
            enabled: snapshot.enabled,
          });
        } catch {
          if (current()) setState({ kind: 'error' });
        } finally {
          if (reading === requested) reading = undefined;
        }
      },
    };
    scope.current = owner;
    const retire = () => {
      publishAction(false);
      revision += 1;
      reading = undefined;
      owner.store = undefined;
      // An interrupted write is the only phase transition that can change the durable value.
      if (owner.pending) {
        hasSnapshot = writerSnapshot = false;
        owner.confirmWrite = undefined;
      }
      owner.pending = undefined;
    };
    const invalidate = () => {
      hasSnapshot = writerSnapshot = false;
      owner.confirmWrite = undefined;
      retire();
      setState({ kind: 'loading' });
      owner.refresh();
    };
    const sync = () => {
      const ownsRoute = ownership.isCurrent();
      if (routeCurrent && !ownsRoute) invalidate();
      routeCurrent = ownsRoute;
      const next = ownsRoute && AppState.currentState === 'active';
      if (active === next) return;
      active = next;
      retire();
      if (next && hasSnapshot) owner.armAction();
      else if (next) owner.refresh();
    };
    const unsubscribe = ownership.subscribe(sync);
    const dataClear = subscribeLocalDataClear(invalidate);
    const appState = AppState.addEventListener('change', sync);
    const protection = observeDailyMemoryActionProtectionLoss(
      owner.retireProtection,
    );
    sync();
    return () => {
      publishAction(false);
      protection?.();
      active = false;
      if (scope.current === owner) scope.current = null;
      appState.remove();
      dataClear();
      unsubscribe();
    };
  }, [ownership, publishAction]);
  const change = async (enabled: boolean) => {
    const owner = scope.current;
    const confirmProtection = owner?.confirmWrite;
    if (
      !owner?.current() ||
      !confirmProtection ||
      owner.pending ||
      state.kind === 'view-only' ||
      !('enabled' in state) ||
      enabled === state.enabled ||
      !consumeAction(intent)
    )
      return;
    const attempt = {};
    owner.pending = attempt;
    const current = () =>
      owner.current() &&
      owner.pending === attempt &&
      owner.confirmWrite === confirmProtection;
    const verify = guardDailyMemoryWriteProof(
      confirmProtection,
      current,
      owner.retireProtection,
    );
    let terminalVerified = false;
    const previous = state.enabled;
    setState({ kind: 'writing', enabled: previous });
    try {
      if (!(await verify()) || !current())
        throw new Error('Daily Memory write protection unavailable.');
      const store = owner.store ?? (await openDailyMemoryReferences());
      const owned = () => current() && store.isCurrentDatabase?.() !== false;
      if (!(await verify()) || !owned())
        throw new Error('Daily Memory write owner retired.');
      owner.store = store;
      // A new grant must begin from an exact, still-off durable preference.
      if (
        enabled &&
        (await store.readAutomaticDailyReportMemorySettings(owned))?.enabled !==
          false
      )
        throw new Error('Daily Memory preference could not be confirmed.');
      if (!(await verify()) || !owned())
        throw new Error('Daily Memory write owner retired.');
      const { saved, receipt } =
        await store.changeAutomaticDailyReportMemorySettings(enabled, owned);
      if (!current()) return;
      const read = await store.readAutomaticDailyReportMemorySettings(
        owned,
        receipt,
      );
      terminalVerified = await verify();
      if (!terminalVerified || !owned() || !read)
        throw new Error('Daily Memory write could not be confirmed.');
      if (saved && enabled && read.enabled && !read.publishEnable?.())
        throw new Error('Daily Memory enable receipt retired.');
      setState(
        saved && read.enabled === enabled
          ? { kind: 'ready', enabled }
          : { kind: 'write-error', enabled: read.enabled },
      );
    } catch {
      if (current() && (terminalVerified || (await verify())) && current())
        setState(
          previous
            ? { kind: 'unverified-disable', enabled: true }
            : { kind: 'error' },
        );
    } finally {
      if (current()) {
        owner.pending = undefined;
        owner.armAction();
      }
    }
  };
  const error =
    state.kind === 'error' ||
    state.kind === 'write-error' ||
    state.kind === 'unverified-disable';
  return (
    <SettingsMemoryControl
      title={t('settings.dailyReportMemory.title')}
      description={[
        t('settings.dailyReportMemory.description'),
        t('settings.dailyReportMemory.retention'),
      ]}
      testID="settings-daily-report-memory"
      value={ownership && 'enabled' in state ? state.enabled : undefined}
      disabled={
        !intent || state.kind === 'writing' || state.kind === 'view-only'
      }
      onValueChange={change}
      status={
        state.kind === 'view-only'
          ? t('settings.dailyReportMemory.viewOnly')
          : error
            ? t(
                state.kind === 'unverified-disable' ||
                  (state.kind === 'write-error' && state.enabled)
                  ? 'settings.automaticMemory.disableError'
                  : 'settings.automaticMemory.unavailable',
              )
            : undefined
      }
      unverified={state.kind === 'unverified-disable'}
      error={error}
    />
  );
}
