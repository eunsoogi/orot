import { useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { t } from '../i18n';
import { bindLocalProtectedDataGeneration } from '../encounterReview/localEncounterProtection';
import { subscribeLocalDataClear } from '../storage/localDataClearEvents';
import { SettingsMemoryControl } from './SettingsMemoryControl';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';

type Ports = typeof import('../memory/openSavedGeneratedReportReferences');
type Storage = Awaited<ReturnType<Ports['openSavedGeneratedReportReferences']>>;
const openReferences = () =>
  (
    require('../memory/openSavedGeneratedReportReferences') as Ports
  ).openSavedGeneratedReportReferences();

type State =
  | { kind: 'loading' | 'error' }
  | { kind: 'ready' | 'writing'; enabled: boolean }
  | { kind: 'write-error'; enabled: boolean }
  | { kind: 'unverified-disable'; enabled: true };

/** This local control is independent of ordinary preference memory and provider consent. */
export function SettingsDailyReportMemorySection({
  ownership,
}: {
  readonly ownership?: NavigationRouteOwnership;
}) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const scope = useRef<{
    current: () => boolean;
    store?: Storage;
    pending?: object;
    refresh: () => void;
  } | null>(null);

  useLayoutEffect(() => {
    if (!ownership) return;
    let active = false;
    let routeCurrent = false;
    let hasSnapshot = false;
    let revision = 0;
    let reading: number | undefined;
    const owner: NonNullable<typeof scope.current> = {
      current: () =>
        scope.current === owner &&
        active &&
        ownership.isCurrent() &&
        AppState.currentState === 'active',
      async refresh() {
        if (
          !owner.current() ||
          owner.pending ||
          hasSnapshot ||
          reading !== undefined
        )
          return;
        const requested = ++revision;
        reading = requested;
        const current = () => owner.current() && revision === requested;
        setState({ kind: 'loading' });
        try {
          const confirmProtection = bindLocalProtectedDataGeneration();
          if (!(await confirmProtection?.()) || !current())
            throw new Error('Daily Memory read protection unavailable.');
          const store = await openReferences();
          if (!current()) return;
          const readCurrent = () =>
            current() && store.isCurrentDatabase?.() !== false;
          if (!readCurrent())
            throw new Error('Daily Memory read owner retired.');
          const snapshot =
            await store.readAutomaticDailyReportMemorySettings(readCurrent);
          if (!current()) return;
          if (!(await confirmProtection?.()) || !readCurrent())
            throw new Error('Daily Memory read owner retired.');
          if (!snapshot) throw new Error('Daily Memory value unavailable.');
          owner.store = store;
          hasSnapshot = true;
          setState({ kind: 'ready', enabled: snapshot.enabled });
        } catch {
          if (current()) setState({ kind: 'error' });
        } finally {
          if (reading === requested) reading = undefined;
        }
      },
    };
    scope.current = owner;
    const retire = () => {
      revision += 1;
      reading = undefined;
      owner.store = undefined;
      // An interrupted write is the only phase transition that can change the durable value.
      if (owner.pending) hasSnapshot = false;
      owner.pending = undefined;
    };
    const invalidate = () => {
      hasSnapshot = false;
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
      // Release the secure handle and retire late work, but keep a settled presentation.
      retire();
      if (next) owner.refresh();
    };
    const unsubscribe = ownership.subscribe(sync);
    const dataClear = subscribeLocalDataClear(invalidate);
    // A lock notification keeps the shown setting; only a data clear rereads.
    const appState = AppState.addEventListener('change', sync);
    sync();
    return () => {
      active = false;
      if (scope.current === owner) scope.current = null;
      appState.remove();
      dataClear();
      unsubscribe();
    };
  }, [ownership]);

  const change = async (enabled: boolean) => {
    const owner = scope.current;
    if (
      !owner?.current() ||
      owner.pending ||
      !('enabled' in state) ||
      enabled === state.enabled
    )
      return;
    const attempt = {};
    owner.pending = attempt;
    const current = () => owner.current() && owner.pending === attempt;
    const previous = state.enabled;
    setState({ kind: 'writing', enabled: previous });
    try {
      // A tap may re-open the secure handle after a plain resume; rendering never does.
      const confirmProtection = bindLocalProtectedDataGeneration();
      if (!(await confirmProtection?.()) || !current())
        throw new Error('Daily Memory write protection unavailable.');
      const store = owner.store ?? (await openReferences());
      const owned = () => current() && store.isCurrentDatabase?.() !== false;
      if (!(await confirmProtection?.()) || !owned())
        throw new Error('Daily Memory write owner retired.');
      owner.store = store;
      // A new grant must begin from an exact, still-off durable preference.
      if (
        enabled &&
        (await store.readAutomaticDailyReportMemorySettings(owned))?.enabled !==
          false
      )
        throw new Error('Daily Memory preference could not be confirmed.');
      if (!(await confirmProtection?.()) || !owned())
        throw new Error('Daily Memory write owner retired.');
      const { saved, receipt } =
        await store.changeAutomaticDailyReportMemorySettings(enabled, owned);
      if (!current()) return;
      const read = await store.readAutomaticDailyReportMemorySettings(
        owned,
        receipt,
      );
      if (!read || !(await confirmProtection?.()) || !owned())
        throw new Error('Daily Memory write could not be confirmed.');
      if (saved && enabled && read.enabled && !read.publishEnable?.())
        throw new Error('Daily Memory enable receipt retired.');
      setState(
        saved && read.enabled === enabled
          ? { kind: 'ready', enabled }
          : { kind: 'write-error', enabled: read.enabled },
      );
    } catch {
      if (current())
        setState(
          previous
            ? { kind: 'unverified-disable', enabled: true }
            : { kind: 'error' },
        );
    } finally {
      if (current()) owner.pending = undefined;
    }
  };
  return (
    <SettingsMemoryControl
      title={t('settings.dailyReportMemory.title')}
      description={[
        t('settings.dailyReportMemory.description'),
        t('settings.dailyReportMemory.retention'),
      ]}
      testID="settings-daily-report-memory"
      value={ownership && 'enabled' in state ? state.enabled : undefined}
      disabled={state.kind === 'writing'}
      onValueChange={change}
      status={
        state.kind === 'error' ||
        state.kind === 'write-error' ||
        state.kind === 'unverified-disable'
          ? t(
              state.kind === 'unverified-disable' ||
                (state.kind === 'write-error' && state.enabled)
                ? 'settings.automaticMemory.disableError'
                : 'settings.automaticMemory.unavailable',
            )
          : undefined
      }
      unverified={state.kind === 'unverified-disable'}
      error={
        state.kind === 'error' ||
        state.kind === 'write-error' ||
        state.kind === 'unverified-disable'
      }
    />
  );
}
