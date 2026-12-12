import type { ComponentRef } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import type { StoredMeal } from '@orot/storage';
import { mealNutritionTotals } from '@orot/domain';
import { t } from '../i18n';
import { AppText as Text } from '../layout/AppText';
import { CheckboxIndicator } from '../layout/CheckboxIndicator';
import {
  formatMealClock,
  formatMealTimestamp,
  menuSummary,
  partyLabel,
  slotLabel,
} from './dietFormat';
import { MealMenuAiBadge, mealMenuAiChip } from './MealMenuAiBadge';
import type { MealPhotoFiles } from './mealPhotoNative';
import { mealCardStyles as styles } from './mealCardStyles';
import { MealPhotoCapsule } from './MealPhotoCapsule';
import { MealPhotoView } from './MealPhotoView';
import type { MealCardSelection } from './useDietExportSelection';
import { useMealCardPager } from './useMealCardPager';
import { useAccessibilityFocus } from '../layout/useAccessibilityFocus';
import { dietNutrientSummary } from './DietNutritionSummary';

function mealCardEnergy(meal: StoredMeal['meal']): string | null {
  const total = mealNutritionTotals(meal.menuItems);
  return total ? dietNutrientSummary('energyKcal', total.energyKcal) : null;
}

/** Spoken as one element: "점심, 오후 12:34, 김치찌개 외 1개, 함께 먹은 인원 3명, 사진 2장" (SPEC 10.3). */
export function mealCardAccessibilityLabel({
  meal,
  photos,
}: StoredMeal): string {
  const menu = menuSummary(meal);
  const energy = mealCardEnergy(meal);
  return t('diet.card.accessibility', {
    slot: slotLabel(meal.slot),
    time: formatMealClock(meal.occurredAt, meal.utcOffsetMinutes),
    menu: menu ? `, ${menu}` : '',
    energy: energy ? `, ${energy}` : '',
    party:
      meal.partySize === null
        ? ''
        : `, ${t('diet.party.accessibility', { count: meal.partySize })}`,
    count: photos.length,
  });
}

/**
 * A meal on the 식단 home (DESIGN_SPEC area 3): photos with time and page badges, slot, party
 * size and menu chips. In selection mode (5.3) a press toggles the meal instead, shown by a
 * checkbox, an outline and a "선택됨" badge, never by color alone.
 */
export function MealCard({
  stored,
  disabled = false,
  files,
  onOpen,
  selection,
  focusKey,
}: {
  readonly stored: StoredMeal;
  readonly disabled?: boolean;
  readonly files: Record<string, MealPhotoFiles> | null;
  readonly onOpen: () => void;
  readonly selection?: MealCardSelection;
  readonly focusKey?: string | null;
}) {
  const { meal, photos } = stored;
  const pager = useMealCardPager(photos.length);
  const card = useAccessibilityFocus<ComponentRef<typeof View>>(focusKey);
  const party = partyLabel(meal.partySize);
  const energy = mealCardEnergy(meal);
  const label = [mealCardAccessibilityLabel(stored), selection?.reason];
  const cardDisabled =
    disabled ||
    Boolean(selection && !selection.selected && !selection.selectable);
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
      accessibilityLabel={label.filter(Boolean).join(', ')}
      accessibilityRole="button"
      disabled={cardDisabled}
      accessibilityState={
        selection
          ? {
              selected: selection.selected,
              disabled: cardDisabled,
            }
          : disabled
            ? { disabled: true }
            : undefined
      }
      onAccessibilityAction={event =>
        pager.moveBy(event.nativeEvent.actionName === 'nextPhoto' ? 1 : -1)
      }
      onPress={onOpen}
      ref={card}
      style={({ pressed }) => [
        styles.card,
        pressed && styles.pressed,
        selection?.selected && styles.selected,
        selection && !selection.selectable && styles.unselectable,
        selection?.limited && styles.limited,
      ]}
      testID={`diet-meal-card-${meal.id}`}
    >
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        onLayout={pager.onLayout}
        style={styles.photoArea}
        testID="diet-meal-card-photo-area"
      >
        <ScrollView
          horizontal
          onContentSizeChange={pager.onContentSizeChange}
          onMomentumScrollEnd={pager.onMomentumScrollEnd}
          onScrollBeginDrag={pager.onScrollBeginDrag}
          pagingEnabled
          ref={pager.pager}
          showsHorizontalScrollIndicator={false}
          testID="diet-meal-card-pager"
        >
          {photos.map(photo => (
            <MealPhotoView
              files={files === null ? null : files[photo.id]}
              key={photo.id}
              style={{ width: pager.width, aspectRatio: 4 / 3 }}
            />
          ))}
        </ScrollView>
        <MealPhotoCapsule
          style={styles.timestamp}
          testID="diet-meal-card-time"
          text={formatMealTimestamp(meal.occurredAt, meal.utcOffsetMinutes)}
        />
        {selection?.selected ? (
          <View style={styles.selectedBadge} testID="diet-meal-card-selected">
            <Text style={styles.selectedText}>{t('diet.export.selected')}</Text>
          </View>
        ) : null}
        {photos.length > 1 ? (
          <MealPhotoCapsule
            style={styles.badge}
            text={t('diet.photoPosition', {
              index: pager.page + 1,
              count: photos.length,
            })}
          />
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
          {selection ? (
            <View style={styles.check}>
              <CheckboxIndicator
                checked={selection.selected}
                disabled={!selection.selectable || selection.limited}
                testID="diet-meal-card-check"
              />
            </View>
          ) : null}
        </View>
        {selection?.reason ? (
          <Text style={styles.reason}>{selection.reason}</Text>
        ) : null}
        {energy ? <Text style={styles.chipText}>{energy}</Text> : null}
        {meal.menuItems.length > 0 ? (
          <View style={styles.chips}>
            {meal.menuItems.map((item, index) => (
              <View
                key={`${item.name}-${index}`}
                style={[
                  styles.chip,
                  item.nameSource === 'ai'
                    ? [styles.aiChip, mealMenuAiChip]
                    : null,
                ]}
                testID={
                  item.nameSource === 'ai' ? 'diet-card-menu-ai' : undefined
                }
              >
                {item.nameSource === 'ai' ? (
                  <MealMenuAiBadge label={false} />
                ) : null}
                <Text style={styles.chipText}>{item.name}</Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}
