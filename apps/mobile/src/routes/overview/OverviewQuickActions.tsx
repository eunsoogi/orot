import { Pressable, StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import { appColors } from '../../layout/appColors';
import { AppText } from '../../layout/AppText';

interface OverviewQuickActionsProps {
  readonly visitDate: string | undefined;
  readonly onReview: () => void;
  readonly onVisit: () => void;
  readonly onAsk: () => void;
}

/** Keep visual and accessibility order aligned using the same wrapping row. */
export function OverviewQuickActions({
  visitDate,
  onReview,
  onVisit,
  onAsk,
}: OverviewQuickActionsProps) {
  const visitFirst = visitDate !== undefined;
  const review = {
    key: 'review',
    label: t('overview.quickActions.review'),
    onPress: onReview,
  };
  const visit = {
    key: 'visit',
    label:
      visitDate !== undefined
        ? t('overview.quickActions.prepare', { date: visitDate })
        : t('overview.quickActions.schedule'),
    onPress: onVisit,
  };
  const ask = {
    key: 'ask',
    label: t('overview.quickActions.ask'),
    onPress: onAsk,
  };
  const actions = visitFirst ? [visit, review, ask] : [review, visit, ask];

  return (
    <View style={styles.group} testID="overview-quick-actions">
      {actions.map(({ key, label, onPress }) => (
        <Pressable
          key={key}
          testID={key === 'visit' ? 'overview-quick-visit' : undefined}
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
