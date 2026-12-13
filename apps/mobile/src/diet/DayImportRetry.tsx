import { Image, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppText as Text } from '../layout/AppText';
import { AppButton } from '../layout/AppButton';
import type { useDayImport } from './useDayImport';

export function DayImportRetry({
  imports,
}: {
  imports: ReturnType<typeof useDayImport>;
}) {
  const { failed, ready, retry, proceed } = imports;
  return (
    <>
      <Text accessibilityRole="alert">{t('diet.day.downloadFailed')}</Text>
      {failed.map((photo, i) => (
        <View key={photo.assetLocalId}>
          <Image
            style={styles.image}
            source={{ uri: 'data:image/jpeg;base64,' + photo.jpeg }}
          />
          <AppButton
            variant="secondary"
            title={t('diet.day.retryOne', {
              number: i + 1,
              time: new Date(photo.assetAt).toLocaleTimeString('ko-KR'),
            })}
            onPress={() => retry([photo])}
          />
        </View>
      ))}
      <AppButton
        title={t('diet.day.retryFailed')}
        onPress={() => retry(failed)}
      />
      {ready ? (
        <AppButton
          title={t('diet.day.keepReady', { count: ready })}
          onPress={proceed}
        />
      ) : null}
    </>
  );
}
const styles = StyleSheet.create({ image: { width: 112, height: 112 } });
