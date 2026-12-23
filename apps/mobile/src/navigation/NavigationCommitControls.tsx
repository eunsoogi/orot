import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText } from '../layout/AppText';
import { GlassIconButton } from '../layout/GlassIconButton';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { providerCatalogContentInset } from '../layout/providerSettingsPresentation';
import { pageActionDescriptor } from './navigationActionDescriptor';
import { settleNavigationRequest } from './nativeNavigationActions';

type Control = Readonly<{
  label: string;
  testID: string;
  disabled?: boolean;
  busy?: boolean;
  onPress: () => void | Promise<unknown>;
}>;

function CommitControl({
  control,
  kind,
  disabled,
}: {
  control: Control;
  kind: 'save' | 'cancel';
  disabled?: boolean;
}) {
  const symbol = kind === 'save' ? 'checkmark' : 'xmark';
  const blocked = Boolean(disabled || control.disabled || control.busy);
  const descriptor = pageActionDescriptor(
    {
      ...control,
      id: `fallback-commit-${kind}`,
      accessibilityLabel: control.label,
      emphasis: kind === 'save' ? 'primary' : 'secondary',
      systemImageName: symbol,
    },
    blocked,
  );
  return (
    <GlassIconButton
      navigationAction={descriptor}
      symbolName={symbol}
      accessibilityLabel={control.label}
      accessibilityState={{ disabled: blocked, busy: control.busy }}
      disabled={blocked}
      onPress={() =>
        settleNavigationRequest(Promise.resolve(control.onPress()))
      }
      style={styles.button}
      testID={control.testID}
    />
  );
}

interface CommitControlsProps {
  reason?: string | null;
  save?: Control;
  cancel?: Control;
  disabled?: boolean;
  railSide?: 'left' | 'right';
  railWidth?: number;
}

/** Preserve the measured owner's choice of fallback while rendering its controls. */
export function navigationCommitFallback({
  pendingCompactDock,
  physicalShort,
  escape,
  ...controls
}: CommitControlsProps & {
  readonly pendingCompactDock: boolean;
  readonly physicalShort: boolean;
  readonly escape: ReactNode;
}) {
  if (pendingCompactDock)
    return <NavigationCommitControls reason={controls.reason} />;
  if (physicalShort) return escape ?? null;
  if (escape !== undefined) return escape;
  return <NavigationCommitControls {...controls} />;
}

/** A decision stays reachable when the shared native host cannot expose its checkmark. */
export function NavigationCommitControls({
  reason,
  save,
  cancel,
  disabled,
  railSide,
  railWidth,
}: CommitControlsProps) {
  if (!reason && !save && !cancel) return null;
  const sideInset =
    railSide === 'left'
      ? { marginLeft: railWidth }
      : { marginRight: railWidth };
  return (
    <View
      style={[styles.footer, sideInset]}
      testID={save ? 'feature-model-commit' : undefined}
    >
      {reason ? (
        <AppText accessibilityRole="status" style={styles.message}>
          {reason}
        </AppText>
      ) : null}
      {save || cancel ? (
        <View style={styles.controls}>
          {cancel ? (
            <CommitControl control={cancel} kind="cancel" disabled={disabled} />
          ) : null}
          {save ? (
            <CommitControl control={save} kind="save" disabled={disabled} />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const touchTarget = 44;
const styles = StyleSheet.create({
  footer: { paddingVertical: appSpacing.xs, gap: appSpacing.sm },
  message: {
    color: appColors.secondary,
    paddingHorizontal: providerCatalogContentInset,
  },
  controls: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: appSpacing.sm,
  },
  button: {
    width: touchTarget,
    height: touchTarget,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
