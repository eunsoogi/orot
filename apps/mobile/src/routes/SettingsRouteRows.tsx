import { useContext, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { ColorValue } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { AppSymbol } from '../layout/AppSymbol';
import { appColors } from '../layout/appColors';
import { t } from '../i18n';
import { settingsListColors } from './settingsListColors';
import { RootTabPresentationAction } from './RetainedRootTabPresentation';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

type SettingsRowTone = 'blue' | 'green' | 'pink' | 'purple' | 'neutral';

interface SettingsRouteRowProps {
  readonly onPress: () => void;
  readonly testID: string;
  readonly title: string;
  readonly symbol: string;
  readonly last?: boolean;
  readonly tone?: SettingsRowTone;
  /** Replaces the title as the spoken name when an accessory adds meaning. */
  readonly accessibilityLabel?: string;
  /** Shown before the chevron, such as a short status. */
  readonly accessory?: ReactNode;
}

/** Keeps each Settings destination as the same accessible, appearance-aware action. */
export function SettingsRouteRow({
  onPress,
  testID,
  title,
  symbol,
  tone = 'blue',
  last = false,
  accessibilityLabel,
  accessory,
}: SettingsRouteRowProps) {
  const isActionCurrent = useContext(RootTabPresentationAction);
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityRole="button"
      onPress={() => {
        if (isActionCurrent?.() !== false) onPress();
      }}
      testID={testID}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <SettingsRouteIcon symbol={symbol} tone={tone} />
      <View style={[styles.rowContent, last && styles.noSeparator]}>
        <Text style={styles.rowTitle}>{title}</Text>
        {accessory}
        <AppSymbol name="chevron.right" size={12} color={appColors.secondary} />
      </View>
    </Pressable>
  );
}

/** Shows the native app version with the same compact row geometry as its neighboring destinations. */
export function SettingsRouteAppInfo({
  version,
}: {
  readonly version?: string;
}) {
  return (
    <View style={styles.row} testID="settings-app-info">
      <SettingsRouteIcon
        symbol="info.circle"
        testID="settings-app-info-icon"
        tone="blue"
      />
      {/* Give native tests the version text itself, independent of matching labels elsewhere. */}
      <Text style={styles.rowTitle} testID="settings-app-info-text">
        {t('app.welcome.title')}
        {version ? ` ${version}` : ''}
      </Text>
    </View>
  );
}

/** Gives action and information rows the same restrained, appearance-aware icon tile. */
function SettingsRouteIcon({
  symbol,
  testID,
  tone,
}: {
  readonly symbol: string;
  readonly testID?: string;
  readonly tone: SettingsRowTone;
}) {
  return (
    <View
      style={[styles.icon, { backgroundColor: tones[tone].background }]}
      testID={testID}
    >
      <AppSymbol name={symbol} size={15} color={tones[tone].foreground} />
    </View>
  );
}

// Semantic icon colors follow system appearance, including the tinted backgrounds.
const tones: Record<
  SettingsRowTone,
  { foreground: ColorValue; background: ColorValue }
> = {
  blue: {
    foreground: appColors.primaryText,
    background: appColors.primarySoft,
  },
  green: { foreground: appColors.green, background: appColors.greenSoft },
  pink: { foreground: appColors.pink, background: appColors.pinkSoft },
  purple: { foreground: appColors.purple, background: appColors.purpleSoft },
  neutral: {
    foreground: appColors.secondary,
    background: appColors.background,
  },
};

const styles = StyleSheet.create({
  icon: {
    width: 28,
    height: 28,
    borderRadius: appRadii.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.md,
    minHeight: 48,
    paddingLeft: appSpacing.lg,
    paddingRight: appSpacing.lg,
  },
  pressed: { opacity: 0.62 },
  // The line starts at the label, not at the icon's leading edge.
  rowContent: {
    flex: 1,
    minHeight: 48,
    paddingVertical: appSpacing.sm,
    gap: appSpacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomColor: settingsListColors.separator,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  noSeparator: { borderBottomWidth: 0 },
  rowTitle: {
    flex: 1,
    minWidth: 0,
    color: appColors.text,
    fontSize: appFontSizes.body,
  },
});
