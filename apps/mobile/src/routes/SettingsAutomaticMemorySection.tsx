import {
  readMemorySettingsPort,
  type MemorySettingsOwner as Owner,
} from './memorySettingsReadPort';
import { useLayoutEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import {
  startMemorySettingRecovery,
  type MemoryRecoveryScope,
} from './recoverMemorySetting';
import { SettingsMemoryControl } from './SettingsMemoryControl';
import {
  wakeMemoryReadAfterUnlock,
  type MemoryUnlockRead,
} from './wakeMemoryReadAfterUnlock';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';

type Connection = {
  readonly owner: Owner;
  readonly read: () => Promise<'on' | 'off' | 'unavailable'>;
};
type Status =
  | 'checking'
  | 'on'
  | 'off'
  | 'unavailable'
  | 'enabling'
  | 'disabling'
  | 'enableError'
  | 'disableError'
  | 'unverifiedDisable';

const isError = (status: Status) =>
  status === 'unavailable' ||
  status === 'enableError' ||
  status === 'disableError' ||
  status === 'unverifiedDisable';

/** This local choice neither grants nor revokes any AI external-transfer scope. */
export function SettingsAutomaticMemorySection({
  ownership,
  routine = false,
  general = false,
}: {
  readonly ownership?: NavigationRouteOwnership;
  readonly routine?: boolean;
  readonly general?: boolean;
}) {
  const settingsKey = general
    ? 'settings.authoredNoteMemory'
    : routine
      ? 'settings.routineMemory'
      : 'settings.automaticMemory';
  const testId = general
    ? 'settings-authored-note-memory'
    : routine
      ? 'settings-routine-memory'
      : 'settings-automatic-memory';
  const [status, setStatus] = useState<Status>('checking');
  const [confirmed, setConfirmed] = useState<boolean>();
  const [rechecking, setRechecking] = useState<boolean | object>(false);
  const routeOwner = useRef<
    | (MemoryRecoveryScope & {
        connection?: Connection;
        refresh(recovery?: MemoryUnlockRead): Promise<void>;
      })
    | null
  >(null);

  useLayoutEffect(() => {
    if (!ownership) return;
    setStatus('checking');
    setConfirmed(undefined);
    let active = false;
    let stopWake: (() => void) | undefined;
    const current = (): boolean =>
      routeOwner.current === scope && active && ownership.isCurrent();
    const scope: NonNullable<typeof routeOwner.current> = {
      current,
      async refresh(recovery) {
        if (!current() || scope.attempt) return;
        scope.neutral = undefined;
        if (recovery) scope.connection = undefined;
        else {
          stopWake?.();
          stopWake = undefined;
        }
        const attempt = {};
        scope.attempt = attempt;
        const live = () => current() && scope.attempt === attempt;
        setRechecking(true);
        setStatus(previous =>
          previous === 'on' || previous === 'off' ? previous : 'checking',
        );
        try {
          const api = readMemorySettingsPort(general, routine);
          if (!live()) return;
          const owner = await api.openOwner();
          if (!live() || recovery?.current() === false) return;
          const read = () => api.readSettings(owner);
          if (!recovery) scope.connection = { owner, read };
          const next = await read();
          if (recovery && !(live() && (await recovery.confirm()))) return;
          if (live() && recovery?.current() !== false) {
            scope.connection = { owner, read };
            scope.neutral = next === 'unavailable' ? {} : undefined;
            setConfirmed(next === 'unavailable' ? undefined : next === 'on');
            setStatus(next);
          }
        } catch (error) {
          if (live()) {
            scope.neutral = {};
            setConfirmed(undefined);
            setStatus('unavailable');
            if (!recovery)
              stopWake = wakeMemoryReadAfterUnlock(
                error,
                current,
                scope.refresh,
              );
          }
        } finally {
          if (live()) {
            if (recovery && !scope.connection) {
              scope.neutral = {};
              setConfirmed(undefined);
              setStatus('unavailable');
            }
            scope.attempt = undefined;
            setRechecking(scope.neutral ?? false);
          }
        }
      },
    };
    routeOwner.current = scope;
    const sync = () => {
      const next = ownership.isCurrent();
      if (next === active) return;
      active = next;
      stopWake?.();
      // Retire actions even when navigation retains the screen instance.
      scope.neutral = undefined;
      scope.cancelRecovery?.();
      scope.attempt = undefined;
      scope.connection = undefined;
      if (next) scope.refresh();
    };
    const unsubscribe = ownership.subscribe(sync);
    sync();
    return () => {
      active = false;
      stopWake?.();
      scope.cancelRecovery?.();
      scope.attempt = undefined;
      if (routeOwner.current === scope) routeOwner.current = null;
      unsubscribe();
    };
  }, [ownership, routine, general]);

  const change = (enabled: boolean) => {
    const scope = routeOwner.current;
    const connection = scope?.connection;
    if (
      !scope?.current() ||
      !connection ||
      scope.attempt ||
      confirmed === undefined ||
      enabled === confirmed
    )
      return;
    scope.neutral = undefined;
    const { owner, read } = connection;
    const attempt = {};
    scope.attempt = attempt;
    const current = () => scope.current() && scope.attempt === attempt;
    // Revoke synchronously on tap, before either the UI or native storage can yield.
    const result = enabled ? owner.enable(current) : owner.revoke();
    setStatus(enabled ? 'enabling' : 'disabling');
    const error = enabled ? 'enableError' : 'disableError';
    // If a known ON revoke cannot be confirmed, keep OFF actionable for retry.
    // A failed enable does not make an unreadable preference safely OFF.
    const unconfirmed = () => {
      scope.neutral = !enabled && confirmed ? undefined : {};
      setConfirmed(!enabled && confirmed ? true : undefined);
      setStatus(!enabled && confirmed ? 'unverifiedDisable' : error);
    };
    result
      .then(async saved => {
        if (!current()) return;
        const observed = await read();
        if (!current()) return;
        if (observed === 'unavailable') {
          unconfirmed();
          return;
        }
        setConfirmed(observed === 'on');
        setStatus(
          saved && observed === (enabled ? 'on' : 'off') ? observed : error,
        );
      })
      .catch(() => {
        if (current()) unconfirmed();
      })
      .finally(() => {
        if (current()) scope.attempt = undefined;
      });
  };

  const scope = routeOwner.current;
  const neutral = ownership && scope?.neutral;
  const busy = (pending: boolean) =>
    setRechecking(pending || scope?.neutral || false);
  const recover = () =>
    startMemorySettingRecovery(scope, neutral, busy, () => ({
      ...readMemorySettingsPort(general, routine),
      title: t(`${settingsKey}.title`),
      publish(connection, value) {
        if (scope) scope.connection = connection;
        setConfirmed(value === 'on');
        setStatus(value);
      },
    }));
  const displayStatus = ownership ? status : 'unavailable';
  const writing = displayStatus === 'enabling' || displayStatus === 'disabling';
  return (
    <SettingsMemoryControl
      title={t(`${settingsKey}.title`)}
      description={[
        t(`${settingsKey}.description`),
        t(`${settingsKey}.retention`),
        t(`${settingsKey}.backup`),
      ]}
      testID={testId}
      value={ownership ? confirmed : undefined}
      disabled={writing || rechecking === true}
      onValueChange={change}
      onRecover={neutral && isError(displayStatus) ? recover : undefined}
      status={
        displayStatus === 'on' || displayStatus === 'off'
          ? undefined
          : t(
              `${settingsKey}.${displayStatus === 'unverifiedDisable' ? 'disableError' : displayStatus}`,
            )
      }
      error={isError(displayStatus)}
      unverified={displayStatus === 'unverifiedDisable'}
    />
  );
}
