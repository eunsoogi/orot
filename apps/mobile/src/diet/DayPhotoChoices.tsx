import { t } from '../i18n';
import { Image, Pressable, StyleSheet } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import type { DayPhoto } from './mealPhotoNative';
import type { useDayClassification } from './useDayClassification';

// Confirmation reveals everything on request. Results start with food candidates only.
export function DayPhotoChoices({
  entries,
  expanded,
  flow,
}: {
  entries: DayPhoto[];
  expanded: boolean;
  flow: ReturnType<typeof useDayClassification>;
}) {
  const { results, checked } = flow;
  return (
    <>
      {entries.map(p => {
        const id = p.assetLocalId;
        const verdict = results?.get(id);
        if (!expanded && verdict !== 'food') return null;
        const label =
          new Date(p.assetAt).toLocaleTimeString('ko-KR') +
          ' · ' +
          (verdict
            ? {
                food: t('diet.day.food'),
                other: t('diet.day.other'),
                unsure: t('diet.day.unsure'),
              }[verdict]
            : t('diet.day.send'));
        return (
          <Pressable
            key={id}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: checked.has(id) }}
            accessibilityLabel={label}
            onPress={() => {
              const next = new Set(checked);
              if (!next.delete(id)) next.add(id);
              flow.setChecked(next);
            }}
          >
            <Image
              style={styles.image}
              source={{ uri: 'data:image/jpeg;base64,' + p.jpeg }}
            />
            <Text>
              {checked.has(id) ? '☑' : '☐'} {label}
            </Text>
          </Pressable>
        );
      })}
    </>
  );
}
const styles = StyleSheet.create({ image: { height: 112, width: 112 } });
