import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { useLayoutEffect, useRef } from 'react';
import { ActionSheetIOS, AppState } from 'react-native';
import { AppButton } from '../layout/AppButton';
import { t } from '../i18n';
import { useNavigationRouteActions } from '../navigation/useNavigationRouteActions';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';

import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';

type Choice = {
  readonly id: string;
  readonly label: string;
  readonly disabled?: boolean;
  readonly run: () => void | Promise<void>;
};

/** Menu edges belong to the existing dock action, never to a selected export or rename. */
export function RecordingDetailActionMenu({
  id,
  label,
  accessibilityHint,
  icon,
  choices,
  foregroundOnly = false,
  sourceId,
  active,
  owner,
}: {
  id: string;
  label: string;
  accessibilityHint?: string;
  icon: string;
  sourceId: string;
  active: boolean;
  owner?: NavigationRouteOwnership;
  choices: readonly Choice[];
  foregroundOnly?: boolean;
}) {
  const opened = useRef<symbol | undefined>(undefined);
  const latest = useRef(choices);
  latest.current = choices;
  const retire = () => {
    const token = opened.current;
    opened.current = undefined;
    if (token) ActionSheetIOS.dismissActionSheet();
  };
  useLayoutEffect(() => {
    const unregister = owner?.subscribe(() => {
      if (!owner.isCurrent()) retire();
    });
    const phase = foregroundOnly
      ? subscribeToAppStateChanges(value => {
          if (value !== 'active') retire();
        })
      : undefined;
    const stopProtection = foregroundOnly
      ? createNativeProtectedDataWitness()?.subscribeToLoss(retire, false)
      : undefined;
    return () => {
      stopProtection?.();
      phase?.remove();
      unregister?.();
      retire();
    };
  }, [active, foregroundOnly, owner, sourceId]);
  const onPress = () => {
    if (
      !active ||
      (foregroundOnly && AppState.currentState !== 'active') ||
      owner?.isCurrent() === false ||
      opened.current
    )
      return;
    const entries = latest.current;
    if (!entries.some(item => !item.disabled)) return;
    const token = Symbol(id);
    opened.current = token;
    ActionSheetIOS.showActionSheetWithOptions(
      {
        options: [
          ...entries.map(option => option.label),
          t('recording.library.cancel'),
        ],
        cancelButtonIndex: entries.length,
        disabledButtonIndices: entries.flatMap((option, index) =>
          option.disabled ? [index] : [],
        ),
      },
      index => {
        if (opened.current !== token) return;
        opened.current = undefined;
        if (
          (foregroundOnly && AppState.currentState !== 'active') ||
          owner?.isCurrent() === false
        )
          return;
        const selected = latest.current.find(
          item => item.id === entries[index]?.id,
        );
        if (selected && !selected.disabled) selected.run();
      },
    );
  };
  const disabled = !active || !choices.some(option => !option.disabled);
  const dock = useNavigationRouteActions(
    [
      {
        id,
        label,
        testID: id,
        systemImageName: icon,
        accessibilityLabel: label,
        ...(accessibilityHint ? { accessibilityHint } : {}),
        disabled,
        onPress,
      },
    ],
    active,
  );
  return dock ? null : (
    <AppButton
      title={label}
      accessibilityHint={accessibilityHint}
      testID={id}
      disabled={disabled}
      onPress={onPress}
      variant="secondary"
    />
  );
}
