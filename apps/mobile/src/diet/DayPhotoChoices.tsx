import { groupMealPhotosByTime, mealSlotForLocalTime } from '@orot/domain';
import { slotLabel } from './dietFormat';
import { t } from '../i18n';
import { View, Image, Pressable, StyleSheet } from 'react-native';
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
  const groups = results
    ? groupMealPhotosByTime(
        entries
          .filter(p => results.get(p.assetLocalId) === 'food')
          .map(p => ({ ...p, capturedAt: p.assetAt })),
      )
    : [];
  const starts = new Map(
    groups.map((group, index) => [group[0]!.assetLocalId, index + 1]),
  );
  const ordered = results
    ? [
        ...groups.flat(),
        ...entries.filter(p => results.get(p.assetLocalId) !== 'food'),
      ]
    : entries;
  return (
    <>
      {ordered.map(p => {
        const id = p.assetLocalId;
        const verdict = results?.get(id);
        if (!expanded && verdict !== 'food') return null;
        const number = starts.get(id);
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
          <View key={id}>
            {number ? (
              <Text accessibilityRole="header">
                {t('diet.day.candidate', {
                  number,
                  slot: slotLabel(
                    mealSlotForLocalTime(
                      p.assetAt,
                      -new Date(p.assetAt).getTimezoneOffset(),
                    ),
                  ),
                })}
              </Text>
            ) : null}
            <Pressable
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
          </View>
        );
      })}
    </>
  );
}
const styles = StyleSheet.create({ image: { height: 112, width: 112 } });
