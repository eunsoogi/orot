import { useRef, useState, type ComponentRef } from 'react';
import {
  Pressable,
  StyleSheet,
  View,
  type NativeTouchEvent,
} from 'react-native';
import type { StoredMeal } from '@orot/storage';
import { MEAL_LIMITS, mealNutritionTotals } from '@orot/domain';
import { t } from '../i18n';
import { AppText as Text } from '../layout/AppText';
import { CheckboxIndicator } from '../layout/CheckboxIndicator';
import { formatMealClock, partyLabel, slotLabel } from './dietFormat';
import { displayedMealPartySize } from './mealEdits';
import {
  MealCardMenuPills,
  MealCardPill,
  mealCardMenuAccessibilityLabel,
} from './MealCardMenuPills';
import { dietCompactNutrientNotes } from './dietNutrientPresentation';
import type { MealPhotoFiles } from './mealPhotoNative';
import { mealCardStyles as styles } from './mealCardStyles';
import { MealCardMedia } from './SavedMealCardPhotos';
import type { DietRepository } from './dietRepository';
import type { MealCardSelection } from './useDietExportSelection';
import { useMealPhotoPager } from './useMealPhotoPager';
import { acceptedGestureFeedback } from '../layout/acceptedGestureFeedback';
import { useAccessibilityFocus } from '../layout/useAccessibilityFocus';
import {
  DietNutritionSummary,
  dietMacroKeys,
  dietNutrientPresentation,
} from './DietNutritionSummary';

export function mealCardAccessibilityLabel({
  meal,
  photos,
}: StoredMeal): string {
  const party = displayedMealPartySize(meal);
  const items = meal.menuItems
    .slice(0, MEAL_LIMITS.menuItemsPerMeal)
    .map(mealCardMenuAccessibilityLabel)
    .join('; ');
  return t('diet.card.accessibility', {
    slot: slotLabel(meal.slot),
    time: formatMealClock(meal.occurredAt, meal.utcOffsetMinutes),
    menu: items ? `, ${items}` : '',
    energy: '',
    party:
      party === null
        ? ''
        : `, ${t('diet.party.accessibility', { count: party })}`,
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
  onSelectForExport,
  selection,
  focusKey,
  mediaCurrent,
  stampRepository,
  stampCurrent,
  stampSettledCurrent,
  onMediaDragStart,
}: {
  readonly stored: StoredMeal;
  readonly disabled?: boolean;
  readonly files: Record<string, MealPhotoFiles> | null;
  readonly onOpen: () => void;
  readonly onSelectForExport?: () => boolean | undefined;
  readonly selection?: MealCardSelection;
  readonly focusKey?: string | null;
  readonly mediaCurrent?: () => boolean;
  readonly stampRepository?: DietRepository;
  readonly stampCurrent?: () => boolean;
  readonly stampSettledCurrent?: () => boolean;
  readonly onMediaDragStart?: () => void;
}) {
  const { meal, photos } = stored;
  const pager = useMealPhotoPager(
    meal.id,
    photos,
    mediaCurrent,
    stampCurrent !== undefined,
  );
  const [photoLoading, setPhotoLoading] = useState(false);
  const card = useAccessibilityFocus<ComponentRef<typeof View>>(focusKey);
  const party = partyLabel(displayedMealPartySize(meal));
  const totals = mealNutritionTotals(meal.menuItems);
  const label = [mealCardAccessibilityLabel(stored), selection?.reason];
  if (totals)
    label.push(
      ([...dietMacroKeys, 'energyKcal', 'sodiumMg'] as const)
        .map(key => {
          const nutrient = dietNutrientPresentation(key, totals[key]);
          const { amount, unit } = nutrient;
          const qualifiers = dietCompactNutrientNotes(nutrient);
          return `${t(`diet.nutrition.${key}`)} ${amount === null ? t('diet.nutrition.missing') : [`${amount} ${unit}`, ...qualifiers].join(' ')}`;
        })
        .join(', '),
    );
  const cardDisabled =
    disabled ||
    Boolean(selection && !selection.selected && !selection.selectable);
  const dragStarted = useRef(false);
  const consumedTouch = useRef<NativeTouchEvent['identifier']>(undefined);
  const cancelPendingLongPress = () => {
    dragStarted.current = true;
  };
  const mediaDragStart = () => {
    cancelPendingLongPress();
    onMediaDragStart?.();
  };
  const selectForExport = !cardDisabled ? onSelectForExport : undefined;
  const accessibilityActions = [
    ...(selectForExport
      ? [{ name: 'selectForExport', label: t('diet.export.selectMeal') }]
      : []),
    ...(photos.length > 1
      ? [
          { name: 'previousPhoto', label: t('diet.photoPrevious') },
          { name: 'nextPhoto', label: t('diet.photoNext') },
        ]
      : []),
  ];
  return (
    <Pressable
      accessibilityActions={
        accessibilityActions.length ? accessibilityActions : undefined
      }
      accessibilityLabel={label.filter(Boolean).join(', ')}
      accessibilityRole="button"
      accessibilityHint={photoLoading ? t('diet.photoStampLoading') : undefined}
      disabled={cardDisabled}
      accessibilityState={
        selection
          ? {
              selected: selection.selected,
              busy: photoLoading,
              disabled: cardDisabled,
            }
          : disabled || photoLoading
            ? { disabled, busy: photoLoading }
            : undefined
      }
      accessibilityValue={
        photos.length > 1
          ? {
              text: t('diet.photoLabel', {
                index: pager.page + 1,
                count: photos.length,
              }),
            }
          : undefined
      }
      onAccessibilityAction={({ nativeEvent: { actionName } }) => {
        if (actionName === 'selectForExport') selectForExport?.();
        else if (actionName === 'nextPhoto' || actionName === 'previousPhoto')
          pager.moveBy(actionName === 'nextPhoto' ? 1 : -1);
      }}
      onLongPress={
        selectForExport
          ? event => {
              if (!dragStarted.current && selectForExport()) {
                consumedTouch.current = event?.nativeEvent?.identifier;
                acceptedGestureFeedback('longPress');
              }
            }
          : undefined
      }
      onPressIn={() => {
        dragStarted.current = false;
      }}
      onTouchStart={event => {
        if (event.nativeEvent.identifier === consumedTouch.current)
          consumedTouch.current = undefined;
      }}
      onPress={event => {
        // Pressability may finish the same native gesture with the new
        // selection-mode callback after React removes onLongPress.
        if (
          consumedTouch.current !== undefined &&
          event?.nativeEvent?.identifier === consumedTouch.current
        ) {
          consumedTouch.current = undefined;
          return;
        }
        onOpen();
      }}
      ref={card}
      style={({ pressed }) => [
        styles.card,
        pressed && styles.pressed,
        selection && !selection.selectable && styles.unselectable,
        selection?.limited && styles.limited,
      ]}
      testID={`diet-meal-card-${meal.id}`}
    >
      <MealCardMedia
        repository={stampRepository}
        stored={stored}
        files={files}
        pager={pager}
        selected={selection?.selected}
        current={stampCurrent ?? mediaCurrent}
        retainSettled={stampSettledCurrent}
        onDragStart={mediaDragStart}
        onPhotoLoading={setPhotoLoading}
      />
      <View style={styles.body}>
        <View style={[styles.titleRow, styles.exportTitleReserve]}>
          <Text style={styles.slot}>{slotLabel(meal.slot)}</Text>
          {party ? <MealCardPill kind="party">{party}</MealCardPill> : null}
          <MealCardMenuPills items={meal.menuItems} />
          {selection ? (
            <View pointerEvents="none" style={styles.check}>
              <CheckboxIndicator
                checked={selection.selected}
                compact
                disabled={!selection.selectable || selection.limited}
                testID="diet-meal-card-check"
              />
            </View>
          ) : null}
        </View>
        {selection?.reason ? (
          <Text style={styles.reason}>{selection.reason}</Text>
        ) : null}
        <DietNutritionSummary embedded scope="meal" totals={totals} />
      </View>
      {selection?.selected ? (
        <View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, styles.selectedOutline]}
          testID="diet-meal-card-selected-outline"
        />
      ) : null}
    </Pressable>
  );
}
