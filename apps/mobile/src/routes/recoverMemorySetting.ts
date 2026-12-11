import { Alert } from 'react-native';
import { t } from '../i18n';
import { bindLocalProtectedDataGeneration } from '../encounterReview/localEncounterProtection';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import type { MemorySettingsOwner } from './memorySettingsReadPort';

export type MemoryRecoveryConnection = {
  readonly owner: MemorySettingsOwner;
  readonly read: Read;
};
type Read = () => Promise<'on' | 'off' | 'unavailable'>;

/** A neutral row action first reads the selected setting. Only a separate
 * affirmative native confirmation allows revoking that same local scope. */
export async function recoverMemorySetting(input: {
  readonly title: string;
  readonly signal: AbortSignal;
  readonly current: () => boolean;
  readonly openOwner: () => Promise<MemorySettingsOwner>;
  readonly publish: (
    connection: MemoryRecoveryConnection,
    value: 'on' | 'off',
  ) => void;
  readonly readSettings: (owner: MemorySettingsOwner) => ReturnType<Read>;
}) {
  const protection = createNativeProtectedDataWitness();
  const generation = bindLocalProtectedDataGeneration();
  if (!protection || !generation) return;
  let lost = false;
  let dismiss: (() => void) | undefined;
  const retire = () => {
    lost = true;
    dismiss?.();
  };
  const live = () =>
    !lost &&
    !input.signal.aborted &&
    input.current() &&
    protection.isForeground();
  const confirm = async () => live() && (await generation()) && live();
  const stop = protection.subscribeToLoss(retire);
  input.signal.addEventListener('abort', retire, { once: true });
  try {
    if (!(await confirm()) || !live()) return;
    const owner = await input.openOwner();
    if (!live()) return;
    const read: Read = () => input.readSettings(owner);
    const recheck = async () => {
      try {
        return await read();
      } catch {
        return 'unavailable' as const;
      }
    };
    const value = await recheck();
    if (!(await confirm()) || !live()) return;
    if (value !== 'unavailable') return input.publish({ owner, read }, value);

    const approved = await new Promise<boolean>(resolve => {
      dismiss = () => resolve(false);
      Alert.alert(
        input.title,
        t('settings.memoryRecovery.confirm'),
        [
          {
            text: t('settings.memoryRecovery.cancel'),
            style: 'cancel',
            onPress: dismiss,
          },
          {
            text: t('settings.memoryRecovery.turnOff'),
            onPress: () => resolve(true),
          },
        ],
        { cancelable: true, onDismiss: dismiss },
      );
    });
    dismiss = undefined;
    if (!approved || !(await confirm()) || !live()) return;
    if ((await input.openOwner()) !== owner || !live()) return;
    const refreshed = await recheck();
    if (!(await confirm()) || !live()) return;
    // Do not overwrite an authoritative choice that appeared while the alert was open.
    if (refreshed !== 'unavailable')
      return input.publish({ owner, read }, refreshed);
    if (!(await owner.revoke()) || !live()) return;
    const saved = await recheck();
    if (saved === 'off' && (await confirm()) && live())
      input.publish({ owner, read }, saved);
  } finally {
    stop();
    input.signal.removeEventListener('abort', retire);
  }
}

/** An opaque ticket belongs to one authoritative neutral settlement. */
export type MemoryRecoveryScope = {
  neutral?: object;
  attempt?: object;
  cancelRecovery?: () => void;
  current(): boolean;
};

/** Hold the route's existing single-attempt slot across read and native alert. */
export function startMemorySettingRecovery(
  scope: MemoryRecoveryScope | null,
  neutral: object | undefined,
  busy: (value: boolean) => void,
  prepare: () => Omit<
    Parameters<typeof recoverMemorySetting>[0],
    'signal' | 'current'
  >,
) {
  if (
    !scope?.current() ||
    scope.attempt ||
    !neutral ||
    scope.neutral !== neutral
  )
    return;
  scope.neutral = undefined;
  let resolved = false;
  const attempt = new AbortController();
  scope.attempt = attempt;
  scope.cancelRecovery = () => attempt.abort();
  busy(true);
  const current = () => scope.current() && scope.attempt === attempt;
  Promise.resolve()
    .then(() => {
      if (!current()) return;
      const input = prepare();
      return recoverMemorySetting({
        ...input,
        signal: attempt.signal,
        current,
        publish(connection, value) {
          resolved = true;
          input.publish(connection, value);
        },
      });
    })
    .catch(() => undefined)
    .finally(() => {
      if (!current()) return;
      scope.attempt = undefined;
      scope.cancelRecovery = undefined;
      if (!resolved) scope.neutral = {};
      busy(false);
    });
}
