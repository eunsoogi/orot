import { useRef, useState, type ComponentRef } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import type { StoredMeal } from '@orot/storage';
import { t } from '../i18n';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import {
  formatMealClock,
  formatMealTimestamp,
  menuSummary,
  partyLabel,
  slotLabel,
} from './dietFormat';
import type { MealPhotoFiles } from './mealPhotoNative';
import { MealPhotoView } from './MealPhotoView';

/** Spoken as one element: "점심, 오후 12:34, 김치찌개 외 1개, 함께 먹은 인원 3명, 사진 2장" (SPEC 10.3). */
export function mealCardAccessibilityLabel({
  meal,
  photos,
}: StoredMeal): string {
  const menu = menuSummary(meal);
  return t('diet.card.accessibility', {
    slot: slotLabel(meal.slot),
    time: formatMealClock(meal.occurredAt, meal.utcOffsetMinutes),
    menu: menu ? `, ${menu}` : '',
    party:
      meal.partySize === null
        ? ''
        : `, ${t('diet.party.accessibility', { count: meal.partySize })}`,
    count: photos.length,
  });
}

/**
 * A meal on the 식단 home (DESIGN_SPEC area 3): photos with the time overlay and page
 * badge, then slot, party size when entered, and menu chips. Nutrition arrives in PR 4.
 */
export function MealCard({
  stored,
  files,
  onOpen,
}: {
  readonly stored: StoredMeal;
  readonly files: Record<string, MealPhotoFiles> | null;
  readonly onOpen: () => void;
}) {
  const { meal, photos } = stored;
  const [page, setPage] = useState(0);
  const [width, setWidth] = useState(0);
  const pager = useRef<ComponentRef<typeof ScrollView>>(null);
  const party = partyLabel(meal.partySize);
  const showPage = (next: number) => {
    const index = Math.max(0, Math.min(photos.length - 1, next));
    setPage(index);
    pager.current?.scrollTo({ x: index * width, animated: false });
  };
  return (
    <Pressable
      accessibilityActions={
        photos.length > 1
          ? [
              { name: 'previousPhoto', label: t('diet.photoPrevious') },
              { name: 'nextPhoto', label: t('diet.photoNext') },
            ]
          : undefined
      }
      accessibilityLabel={mealCardAccessibilityLabel(stored)}
      accessibilityRole="button"
      onAccessibilityAction={event =>
        showPage(page + (event.nativeEvent.actionName === 'nextPhoto' ? 1 : -1))
      }
      onPress={onOpen}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      testID={`diet-meal-card-${meal.id}`}
    >
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        onLayout={event => setWidth(event.nativeEvent.layout.width)}
        style={styles.photoArea}
      >
        <ScrollView
          horizontal
          onMomentumScrollEnd={event =>
            width > 0 &&
            setPage(Math.round(event.nativeEvent.contentOffset.x / width))
          }
          pagingEnabled
          ref={pager}
          showsHorizontalScrollIndicator={false}
        >
          {photos.map(photo => (
            <MealPhotoView
              files={files === null ? null : files[photo.id]}
              key={photo.id}
              style={{ width, aspectRatio: 4 / 3 }}
            />
          ))}
        </ScrollView>
        <View style={styles.timestamp}>
          <Text style={styles.timestampText}>
            {formatMealTimestamp(meal.occurredAt, meal.utcOffsetMinutes)}
          </Text>
        </View>
        {photos.length > 1 ? (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>
              {t('diet.photoPosition', {
                index: page + 1,
                count: photos.length,
              })}
            </Text>
          </View>
        ) : null}
      </View>
      <View style={styles.body}>
        <View style={styles.titleRow}>
          <Text style={styles.slot}>{slotLabel(meal.slot)}</Text>
          {party ? (
            <View style={styles.party}>
              <Text style={styles.partyText}>{party}</Text>
            </View>
          ) : null}
        </View>
        {meal.menuItems.length > 0 ? (
          <View style={styles.chips}>
            {meal.menuItems.map((item, index) => (
              <View key={`${item.name}-${index}`} style={styles.chip}>
                <Text numberOfLines={1} style={styles.chipText}>
                  {item.name}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: appColors.surface,
    borderRadius: 18,
    overflow: 'hidden',
  },
  pressed: { opacity: 0.85 },
  photoArea: { width: '100%', aspectRatio: 4 / 3 },
  timestamp: {
    position: 'absolute',
    left: 12,
    bottom: 12,
    borderRadius: 999,
    backgroundColor: 'rgba(16,19,24,0.72)',
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  timestampText: {
    color: '#ffffff',
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  badge: {
    position: 'absolute',
    right: 12,
    top: 12,
    borderRadius: 999,
    backgroundColor: 'rgba(16,19,24,0.72)',
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  badgeText: { color: '#ffffff', fontSize: 13, fontVariant: ['tabular-nums'] },
  body: { gap: 8, padding: 16 },
  titleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  slot: { color: appColors.text, fontSize: 17, fontWeight: '700' },
  party: {
    backgroundColor: appColors.primarySoft,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  partyText: { color: appColors.primaryText, fontSize: 13, fontWeight: '600' },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    maxHeight: 76,
    overflow: 'hidden',
  },
  chip: {
    backgroundColor: appColors.background,
    borderRadius: 999,
    maxWidth: '100%',
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  chipText: { color: appColors.text, fontSize: 14 },
});
