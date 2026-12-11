import { useRef, useState, type ComponentRef } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import type { StoredMeal } from '@orot/storage';
import { t } from '../i18n';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { CheckboxIndicator } from '../layout/CheckboxIndicator';
import {
  formatMealClock,
  formatMealTimestamp,
  menuSummary,
  partyLabel,
  slotLabel,
} from './dietFormat';
import type { MealPhotoFiles } from './mealPhotoNative';
import { MealPhotoCapsule } from './MealPhotoCapsule';
import { MealPhotoView } from './MealPhotoView';
import type { MealCardSelection } from './useDietExportSelection';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { useAccessibilityFocus } from '../layout/useAccessibilityFocus';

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
  const [page, setPage] = useState(0);
  const [width, setWidth] = useState(0);
  const pager = useRef<ComponentRef<typeof ScrollView>>(null);
  const card = useAccessibilityFocus<ComponentRef<typeof View>>(focusKey);
  const party = partyLabel(meal.partySize);
  const label = [mealCardAccessibilityLabel(stored), selection?.reason];
  const cardDisabled =
    disabled ||
    Boolean(selection && !selection.selected && !selection.selectable);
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
        showPage(page + (event.nativeEvent.actionName === 'nextPhoto' ? 1 : -1))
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
              index: page + 1,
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
        {meal.menuItems.length > 0 ? (
          <View style={styles.chips}>
            {meal.menuItems.map((item, index) => (
              <View key={`${item.name}-${index}`} style={styles.chip}>
                <Text style={styles.chipText}>{item.name}</Text>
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
    borderRadius: appRadii.card,
    overflow: 'hidden',
  },
  pressed: { opacity: 0.85 },
  selected: { borderColor: appColors.primaryText, borderWidth: 2 },
  unselectable: { opacity: 0.55 },
  limited: { opacity: 0.65 },
  selectedBadge: {
    backgroundColor: appColors.primaryAction,
    borderRadius: appRadii.full,
    left: 12,
    paddingHorizontal: appSpacing.compact,
    paddingVertical: appSpacing.xs,
    position: 'absolute',
    top: 12,
  },
  selectedText: {
    color: appColors.onPrimary,
    fontSize: appFontSizes.footnote,
    fontWeight: '700',
  },
  check: { marginLeft: 'auto' },
  reason: { color: appColors.secondary, fontSize: appFontSizes.footnote },
  photoArea: { width: '100%', aspectRatio: 4 / 3 },
  timestamp: {
    left: 12,
    bottom: 12,
    paddingHorizontal: appSpacing.compact,
    paddingVertical: appSpacing.xs,
  },
  badge: { right: 12, top: 12 },
  body: { gap: appSpacing.sm, padding: appSpacing.lg },
  titleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: appSpacing.sm,
  },
  slot: {
    color: appColors.text,
    fontSize: appFontSizes.headline,
    fontWeight: '700',
  },
  party: {
    backgroundColor: appColors.primarySoft,
    borderRadius: appRadii.full,
    paddingHorizontal: appSpacing.sm,
    paddingVertical: appSpacing.micro,
  },
  partyText: {
    color: appColors.primaryText,
    fontSize: appFontSizes.footnote,
    fontWeight: '600',
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.tight },
  chip: {
    backgroundColor: appColors.background,
    borderRadius: appRadii.full,
    maxWidth: '100%',
    paddingHorizontal: appSpacing.compact,
    paddingVertical: appSpacing.xs,
  },
  chipText: { color: appColors.text, fontSize: appFontSizes.subhead },
});
