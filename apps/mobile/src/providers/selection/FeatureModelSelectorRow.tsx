import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppSymbol } from '../../layout/AppSymbol';
import { AppText } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import {
  SystemSelectionMenu,
  type SystemSelectionChoice,
} from '../../layout/GlassIconButton';
import { SettingsListRowFrame } from '../../routes/SettingsListRowFrame';

const paint = {
  pointerEvents: 'none',
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/** The native menu owns the whole row except for the separately focusable catalog action. */
export function FeatureModelSelectorRow({
  testID,
  label,
  value,
  selected,
  choices,
  onSelect,
  disabled,
  last,
  catalogAction,
}: {
  readonly testID: string;
  readonly label: string;
  readonly value: string;
  readonly selected?: string;
  readonly choices: readonly SystemSelectionChoice[];
  readonly onSelect: (id: string) => void;
  readonly disabled?: boolean;
  readonly last?: boolean;
  readonly catalogAction?: ReactNode;
}) {
  return (
    <View style={styles.inset}>
      <SystemSelectionMenu
        testID={testID}
        label={label}
        value={value}
        selected={selected}
        choices={choices}
        disabled={disabled}
        onSelect={onSelect}
      >
        {control => (
          <SettingsListRowFrame
            last={last}
            style={styles.row}
            testID={testID + '-row'}
          >
            {control}
            <View {...paint} style={styles.label} testID={testID + '-label'}>
              <AppText>{label}</AppText>
            </View>
            {catalogAction ? (
              <View
                pointerEvents="box-none"
                style={styles.action}
                testID={testID + '-refresh-lane'}
              >
                {catalogAction}
              </View>
            ) : null}
            <View {...paint} style={styles.trailing} testID={testID + '-value'}>
              <AppText style={styles.value}>{value}</AppText>
              <AppSymbol
                name="chevron.up.chevron.down"
                size={12}
                color={appColors.secondary}
              />
            </View>
          </SettingsListRowFrame>
        )}
      </SystemSelectionMenu>
    </View>
  );
}

const styles = StyleSheet.create({
  inset: { paddingHorizontal: appSpacing.md },
  row: { minHeight: 44, paddingVertical: appSpacing.none, gap: appSpacing.xs },
  label: { flexShrink: 1, maxWidth: '45%' },
  trailing: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: appSpacing.xs,
  },
  value: {
    flexShrink: 1,
    minWidth: 0,
    color: appColors.text,
    textAlign: 'right',
  },
  action: { zIndex: 1, flexShrink: 0, marginLeft: appSpacing.micro },
});
