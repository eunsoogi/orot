import {
  readMemorySettingsPort,
  type MemorySettingsOwner as Owner,
} from './memorySettingsReadPort';
import { useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, Switch } from 'react-native';
import { t } from '../i18n';
import {
  SettingsMemoryControl,
  settingsMemorySwitchStyle,
} from './SettingsMemoryControl';
import {
  wakeMemoryReadAfterUnlock,
  type MemoryUnlockRead,
} from './wakeMemoryReadAfterUnlock';
import { SettingsMemoryAction } from './SettingsMemoryAction';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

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
  | 'disableError';

const isError = (status: Status) =>
  status === 'unavailable' ||
  status === 'enableError' ||
  status === 'disableError';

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
  const [rechecking, setRechecking] = useState(false);
  const routeOwner = useRef<{
    connection?: Connection;
    attempt?: object;
    refresh(recovery?: MemoryUnlockRead): Promise<void>;
    current(): boolean;
  } | null>(null);

  useLayoutEffect(() => {
    if (!ownership) return;
    setStatus('checking');
    let active = false;
    let stopWake: (() => void) | undefined;
    const current = (): boolean =>
      routeOwner.current === scope && active && ownership.isCurrent();
    const scope: NonNullable<typeof routeOwner.current> = {
      current,
      async refresh(recovery) {
        if (!current() || scope.attempt) return;
        if (recovery) scope.connection = undefined;
        else {
          stopWake?.();
          stopWake = undefined;
        }
        const attempt = {};
        scope.attempt = attempt;
        const live = () => current() && scope.attempt === attempt;
        // Logical Back admission must fence writes while the store reopens.
        // Keep the settled preference and its Switch mounted during that check.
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
            setStatus(next);
          }
        } catch (error) {
          if (live()) {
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
            if (recovery && !scope.connection) setStatus('unavailable');
            scope.attempt = undefined;
            setRechecking(false);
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
      // This invalidates a pending enable before a logical route change returns,
      // even where native navigation retains the previous screen instance.
      scope.attempt = undefined;
      scope.connection = undefined;
      if (next) scope.refresh();
    };
    const unsubscribe = ownership.subscribe(sync);
    sync();
    return () => {
      active = false;
      stopWake?.();
      scope.attempt = undefined;
      if (routeOwner.current === scope) routeOwner.current = null;
      unsubscribe();
    };
  }, [ownership, routine, general]);

  const change = (enabled: boolean) => {
    const scope = routeOwner.current;
    const connection = scope?.connection;
    if (!scope?.current() || !connection || scope.attempt) return;
    const { owner, read } = connection;
    const attempt = {};
    scope.attempt = attempt;
    const current = () => scope.current() && scope.attempt === attempt;
    // Revoke synchronously on tap, before either the UI or native storage can yield.
    const result = enabled ? owner.enable(current) : owner.revoke();
    setStatus(enabled ? 'enabling' : 'disabling');
    const error = enabled ? 'enableError' : 'disableError';
    result
      .then(async saved => {
        if (!current()) return;
        if (!saved) {
          setStatus(error);
          return;
        }
        const observed = await read();
        if (current())
          setStatus(observed === (enabled ? 'on' : 'off') ? observed : error);
      })
      .catch(() => {
        if (current()) setStatus(error);
      })
      .finally(() => {
        if (current()) scope.attempt = undefined;
      });
  };

  const displayStatus = ownership ? status : 'unavailable';
  const writing = displayStatus === 'enabling' || displayStatus === 'disabling';
  const disabled = writing || rechecking;
  const available = displayStatus === 'on' || displayStatus === 'off';
  return (
    <SettingsMemoryControl
      title={t(`${settingsKey}.title`)}
      description={[
        t(`${settingsKey}.description`),
        t(`${settingsKey}.retention`),
        t(`${settingsKey}.backup`),
      ]}
      testID={testId}
      control={
        available || writing ? (
          <Switch
            style={settingsMemorySwitchStyle}
            accessibilityLabel={t(`${settingsKey}.title`)}
            testID={`${testId}-toggle`}
            accessibilityState={{ disabled }}
            disabled={disabled}
            value={displayStatus === 'on' || displayStatus === 'disabling'}
            onValueChange={next => {
              if (available && next !== (displayStatus === 'on')) change(next);
            }}
          />
        ) : undefined
      }
    >
      {!available ? (
        <Text
          accessibilityRole={isError(displayStatus) ? 'alert' : undefined}
          accessibilityLiveRegion="polite"
          style={styles.body}
          testID={`${testId}-status`}
        >
          {t(`${settingsKey}.${displayStatus}`)}
        </Text>
      ) : null}
      {displayStatus === 'unavailable' && routeOwner.current?.connection ? (
        <Text style={styles.body}>{t(`${settingsKey}.recovery`)}</Text>
      ) : null}
      {isError(displayStatus) && routeOwner.current?.connection ? (
        <SettingsMemoryAction
          settingsKey={settingsKey}
          testId={testId}
          action="disable"
          onPress={() => change(false)}
        />
      ) : null}
      {isError(displayStatus) && ownership ? (
        <SettingsMemoryAction
          settingsKey={settingsKey}
          testId={testId}
          action="retry"
          onPress={() => routeOwner.current?.refresh()}
        />
      ) : null}
    </SettingsMemoryControl>
  );
}

const styles = StyleSheet.create({
  body: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
  },
});
