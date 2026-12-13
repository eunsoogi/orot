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
