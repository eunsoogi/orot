import type { StyleProp, ViewStyle } from 'react-native';
import { t } from '../i18n';
import { GlassIconButton } from '../layout/GlassIconButton';
import { pageActionDescriptor } from '../navigation/navigationActionDescriptor';
import type { NavigationRouteAction } from '../navigation/useNavigationPrimaryAction';

export interface DietHomeControls {
  readonly busy: boolean;
  readonly showsAdd: boolean;
  readonly onAdd: () => void;
  readonly showsExport: boolean;
  readonly selectionActions?: readonly NavigationRouteAction[];
  readonly canExport: boolean;
  readonly onExport: () => void;
}

export function dietHomeControlActions({
  busy,
  showsAdd,
  onAdd,
  showsExport,
  selectionActions = [],
  canExport,
  onExport,
}: DietHomeControls): readonly NavigationRouteAction[] {
  return [
    ...selectionActions,
    ...(showsExport
      ? [
          {
            id: 'diet-export-select',
            accessibilityHint: t('diet.export.selectHint'),
            accessibilityLabel: t('diet.export.selectLabel'),
            label: t('diet.export.selectLabel'),
            disabled: !canExport,
            onPress: onExport,
            systemImageName: 'square.and.arrow.up',
            testID: 'diet-export-select',
          },
        ]
      : []),
    ...(showsAdd
      ? [
          {
            id: 'diet-add',
            accessibilityLabel: t('diet.addPhotoLabel'),
            label: t('diet.addPhotoLabel'),
            disabled: busy,
            busy,
            onPress: onAdd,
            systemImageName: 'plus',
            testID: 'diet-add',
          },
        ]
      : []),
  ];
}

/**
 * Shows the actions in the header when the rail and the bottom row do not carry them.
 * Only a destructive action takes its tone from the shared descriptor. The others stay
 * neutral, because an action without `emphasis` would otherwise become the accent one.
 */
export function DietHomeHeaderControls({
  buttonStyle,
  ...props
}: DietHomeControls & { readonly buttonStyle: StyleProp<ViewStyle> }) {
  return dietHomeControlActions(props).map(action => (
    <GlassIconButton
      key={action.id}
      navigationAction={{
        ...pageActionDescriptor(action, false),
        neutralSelection: !action.destructive,
      }}
      accessibilityHint={action.accessibilityHint}
      accessibilityLabel={action.accessibilityLabel ?? action.label}
      accessibilityRole="button"
      accessibilityState={{ disabled: action.disabled, busy: action.busy }}
      disabled={action.disabled}
      onPress={action.onPress}
      style={buttonStyle}
      symbolName={action.systemImageName ?? 'xmark'}
      testID={action.testID}
    />
  ));
}
