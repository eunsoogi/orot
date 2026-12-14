import { View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { dietHomeStyles as styles } from './dietHomeStyles';

/** Keep the existing fallback photo action when the current day contains no meals. */
export function DietHomeEmpty({
  hasAnyMeal,
  busy,
  onAdd,
}: {
  readonly hasAnyMeal: boolean;
  readonly busy: boolean;
  readonly onAdd: () => void;
}) {
  return (
    <View style={styles.empty} testID="diet-empty">
      <Text style={styles.emptyText}>
        {hasAnyMeal ? t('diet.empty.day') : t('diet.empty.first')}
      </Text>
      <AppButton
        busy={busy}
        onPress={onAdd}
        testID="diet-empty-add"
        title={t('diet.addPhoto')}
        variant="secondary"
      />
    </View>
  );
}

/** Loading, load-error, and empty-day views for the Diet home route. */
export function DietHomeDayFallback({
  status,
  hasAnyMeal,
  busy,
  onRetry,
  onAdd,
}: {
  readonly status: 'loading' | 'error' | 'empty';
  readonly hasAnyMeal?: boolean;
  readonly busy: boolean;
  readonly onRetry: () => void;
  readonly onAdd: () => void;
}) {
  if (status === 'loading') {
    return (
      <View
        accessibilityLabel={t('diet.loading')}
        style={styles.skeleton}
        testID="diet-loading"
      />
    );
  }
  if (status === 'error') {
    return (
      <View style={styles.error} testID="diet-load-error">
        <Text accessibilityRole="alert" style={styles.errorText}>
          {t('diet.loadFailed')}
        </Text>
        <AppButton
          onPress={onRetry}
          size="compact"
          testID="diet-retry"
          title={t('diet.retry')}
          variant="secondary"
        />
      </View>
    );
  }
  return (
    <DietHomeEmpty hasAnyMeal={Boolean(hasAnyMeal)} busy={busy} onAdd={onAdd} />
  );
}
