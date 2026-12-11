import { StyleSheet, View, type ViewProps } from 'react-native';
import { appSpacing } from '../layout/appSpacing';
import { settingsListColors } from './settingsListColors';

interface SettingsListRowFrameProps extends ViewProps {
  readonly last?: boolean;
  readonly footer?: ViewProps['children'];
}

/** One row layout for settings, permissions, and sync. The optional footer
 * stays outside the centered header and its accessibility group. */
export function SettingsListRowFrame({
  children,
  footer,
  last = false,
  style,
  ...headerProps
}: SettingsListRowFrameProps) {
  return (
    <View style={[styles.frame, !last && styles.separator]}>
      <View {...headerProps} style={[styles.content, style]}>
        {children}
      </View>
      {footer}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  separator: {
    borderBottomColor: settingsListColors.separator,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  content: {
    minHeight: 48,
    paddingVertical: appSpacing.micro,
    gap: appSpacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
  },
});
