import { groupMealPhotosByTime, mealSlotForLocalTime } from '@orot/domain';
import { formatMealClock, slotLabel } from './dietFormat';
import { t } from '../i18n';
import { View, Image, Pressable, StyleSheet } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { appSpacing } from '../layout/appSpacing';
import { CheckboxIndicator } from '../layout/CheckboxIndicator';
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
        const offset = -new Date(p.assetAt).getTimezoneOffset();
        const label =
          formatMealClock(p.assetAt, offset) +
          ' · ' +
          (verdict
            ? {
                food: t('diet.day.food'),
                other: t('diet.day.other'),
                unsure: t('diet.day.unsure'),
                notSent: t('diet.day.notSent'),
              }[verdict]
            : t('diet.day.send'));
        return (
          <View key={id}>
            {number ? (
              <Text accessibilityRole="header">
                {t('diet.day.candidate', {
                  number,
                  slot: slotLabel(mealSlotForLocalTime(p.assetAt, offset)),
                })}
              </Text>
            ) : null}
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: checked.has(id) }}
              accessibilityLabel={label}
              style={styles.row}
              onPress={() => {
                const next = new Set(checked);
                if (!next.delete(id)) next.add(id);
                flow.setChecked(next);
              }}
            >
              <CheckboxIndicator checked={checked.has(id)} compact />
              <Image
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                style={styles.image}
                source={{ uri: 'data:image/jpeg;base64,' + p.jpeg }}
              />
              <Text style={styles.label}>{label}</Text>
            </Pressable>
          </View>
        );
      })}
    </>
  );
}
const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.sm,
    minHeight: 44,
  },
  image: { height: 112, width: 112 },
  label: { flexShrink: 1 },
});
