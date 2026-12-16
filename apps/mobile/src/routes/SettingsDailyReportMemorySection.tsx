import { useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { bindLocalProtectedDataGeneration } from '../encounterReview/localEncounterProtection';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import {
  observeDailyMemoryActionProtection,
  guardDailyMemoryWriteProof,
  useDailyMemoryActionIntent,
} from './useDailyMemoryActionIntent';
import {
  openDailyMemoryReferences,
  readDailyMemorySettingsPresentation,
  dailyMemoryControlProps,
  type DailyMemorySettingsState,
  type DailyMemorySettingsStorage,
} from './readDailyMemorySettingsPresentation';
import { subscribeLocalDataClear } from '../storage/localDataClearEvents';
import { SettingsMemoryControl } from './SettingsMemoryControl';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
export function SettingsDailyReportMemorySection({
  ownership,
}: {
  readonly ownership?: NavigationRouteOwnership;
}) {
  const [state, setState] = useState<DailyMemorySettingsState>({
    kind: 'loading',
  });
  const { intent, publishAction, consumeAction } = useDailyMemoryActionIntent();
  const scope = useRef<{
    current: () => boolean;
    store?: DailyMemorySettingsStorage;
    confirmWrite?: () => Promise<boolean>;
    pending?: object;
    refresh: () => void;
    armAction: () => void;
    retireProtection: (previous?: boolean) => void;
  } | null>(null);
  useLayoutEffect(() => {
    if (!ownership) return;
    let active = false;
    let locked = false;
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
      retireProtection(previous) {
        retire();
        writerSnapshot = previous !== undefined;
        owner.confirmWrite = writerSnapshot
          ? (bindLocalProtectedDataGeneration() ?? undefined)
          : undefined;
        if (!owner.current()) return;
        owner.armAction();
        setState(
          previous === undefined
            ? { kind: 'error' }
            : { kind: 'write-error', enabled: previous },
        );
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
          if (!current()) return;
          if (!result?.current()) {
            setState({ kind: 'error', retryable: true });
            return;
          }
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
          if (current()) setState({ kind: 'error', retryable: true });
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
      if (owner.pending)
        setState(previous =>
          previous.kind === 'writing'
            ? { kind: 'ready', enabled: previous.enabled }
            : previous,
        );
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
      const next = !locked && ownsRoute && AppState.currentState === 'active';
      if (active === next) return;
      active = next;
      retire();
      if (next && hasSnapshot) owner.armAction();
      else if (next) owner.refresh();
    };
    const unsubscribe = ownership.subscribe(sync);
    const dataClear = subscribeLocalDataClear(invalidate);
    const appState = subscribeToAppStateChanges(sync);
    const protection = observeDailyMemoryActionProtection(
      () => {
        locked = true;
        sync();
      },
      () => {
        if (!locked) return;
        locked = false;
        if (writerSnapshot)
          owner.confirmWrite = bindLocalProtectedDataGeneration() ?? undefined;
        sync();
      },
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
    let submitted = false;
    const previous = state.enabled;
    const verify = guardDailyMemoryWriteProof(confirmProtection, current, () =>
      owner.retireProtection(submitted ? undefined : previous),
    );
    let terminalVerified = false;
    setState({ kind: 'writing', enabled: previous });
    try {
      if (!(await verify()) || !current())
        throw new Error('Daily Memory write protection unavailable.');
      const store = owner.store ?? (await openDailyMemoryReferences());
      const owned = () => current() && store.isCurrentDatabase?.() !== false;
      if (!(await verify()) || !owned())
        throw new Error('Daily Memory write owner retired.');
      owner.store = store;
      if (
        enabled &&
        (await store.readAutomaticDailyReportMemorySettings(owned))?.enabled !==
          false
      )
        throw new Error('Daily Memory preference could not be confirmed.');
      if (!(await verify()) || !owned())
        throw new Error('Daily Memory write owner retired.');
      submitted = true;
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
      if (!current()) return;
      if (!submitted) setState({ kind: 'write-error', enabled: previous });
      else if ((terminalVerified || (await verify())) && current())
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
  return (
    <SettingsMemoryControl
      {...dailyMemoryControlProps(
        state,
        Boolean(ownership),
        scope.current?.refresh,
      )}
      onValueChange={change}
    />
  );
}
