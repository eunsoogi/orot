import { readMemorySettingsPort } from './memorySettingsReadPort';
import {
  useAutomaticMemoryPreference,
  type Status,
} from './useAutomaticMemoryPreference';
import { startMemorySettingRecovery } from './recoverMemorySetting';
import { t } from '../i18n';
import { SettingsMemoryControl } from './SettingsMemoryControl';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';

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
  const {
    routeOwner,
    status,
    setStatus,
    confirmed,
    setConfirmed,
    rechecking,
    setRechecking,
    intent,
    publishAction,
    consumeAction,
  } = useAutomaticMemoryPreference(ownership, general, routine);
  const change = (enabled: boolean) => {
    const scope = routeOwner.current;
    const connection = scope?.connection;
    if (
      !scope?.current() ||
      !connection ||
      scope.attempt ||
      confirmed === undefined ||
      enabled === confirmed ||
      !consumeAction(intent)
    )
      return;
    scope.neutral = undefined;
    scope.settled = false;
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
        scope.settled = saved && observed === (enabled ? 'on' : 'off');
        setConfirmed(observed === 'on');
        setStatus(scope.settled ? observed : error);
      })
      .catch(() => {
        if (current()) unconfirmed();
      })
      .finally(() => {
        if (current()) {
          scope.attempt = undefined;
          publishAction(!scope.neutral);
        }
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
        if (scope) {
          scope.connection = connection;
          scope.settled = true;
          publishAction(true);
        }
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
