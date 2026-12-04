import { Pressable, StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import { appColors } from '../../layout/appColors';
import { AppText } from '../../layout/AppText';

interface OverviewQuickActionsProps {
  readonly visitFirst: boolean;
  readonly onOpenTimeline: () => void;
  readonly onOpenSavedMaterials: () => void;
  readonly onVisit: () => void;
  readonly onAsk: () => void;
}

/** Keep visual and accessibility order aligned using the same wrapping row. */
export function OverviewQuickActions({
  visitFirst,
  onOpenTimeline,
  onOpenSavedMaterials,
  onVisit,
  onAsk,
}: OverviewQuickActionsProps) {
  // Share the destination headings so the spoken and visible names match after navigation.
  const timeline = {
    key: 'timeline',
    label: t('healthTimeline.title'),
    onPress: onOpenTimeline,
  };
  const savedMaterials = {
    key: 'savedMaterials',
    label: t('records.recent.savedMaterialsTitle'),
    onPress: onOpenSavedMaterials,
  };
  const visit = {
    key: 'visit',
    label: visitFirst
      ? t('overview.quickActions.prepare')
      : t('overview.quickActions.schedule'),
    onPress: onVisit,
  };
  const ask = {
    key: 'ask',
    label: t('overview.quickActions.ask'),
    onPress: onAsk,
  };
  const actions = visitFirst
    ? [visit, timeline, savedMaterials, ask]
    : [timeline, savedMaterials, visit, ask];

  return (
    <View style={styles.group} testID="overview-quick-actions">
      {actions.map(({ key, label, onPress }) => (
        <Pressable
          key={key}
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={onPress}
          style={({ pressed }) => [
            styles.action,
            visitFirst && key === 'visit' && styles.prominent,
            pressed && styles.pressed,
          ]}
        >
          <AppText style={styles.label}>{label}</AppText>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  action: {
    minHeight: 44,
    minWidth: 44,
    maxWidth: '100%',
    paddingHorizontal: 12,
    paddingVertical: 8,
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: appColors.surface,
  },
  prominent: { backgroundColor: appColors.primarySoft },
  pressed: { opacity: 0.7 },
  label: { fontSize: 16, fontWeight: '600' },
});
