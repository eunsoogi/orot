import { Fragment } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { appSpacing } from '../layout/appSpacing';
import { DietNotice } from './DietNotice';
import { dietMealCardMaximumWidth } from './mealCardStyles';
import type { MealPhotoFiles } from './mealPhotoNative';
import { canMergeWithPrevious, type MealDraft } from './mealRegistration';
import { MealReviewDraft } from './MealReviewDraft';
import {
  MealReviewEditButton,
  mealReviewEditTarget,
} from './MealReviewEditButton';
import { useDietMealGridPlan } from './useDietMealGridPlan';

interface ReviewGridProps {
  readonly drafts: readonly MealDraft[];
  readonly files: Record<string, MealPhotoFiles> | null;
  readonly current: () => boolean;
  readonly disabled: boolean;
  readonly onMerge: (
    index: number,
    before: MealDraft,
    after: MealDraft,
  ) => void;
  readonly onSplit: (
    index: number,
    draft: MealDraft,
    photoIndex: number,
  ) => void;
}

/** Use horizontal gutters for same-row pairs and a leading anchor at a row break.
 * All card and action keys stay in reading order, including after a width change. */
export function MealReviewGrid({
  drafts,
  files,
  current,
  disabled,
  onMerge,
  onSplit,
}: ReviewGridProps) {
  // Reserve two slots whenever the usable lane fits them. Merging or splitting
  // drafts must not resize either the photo surface or its reading position.
  const { setMeasuredWidth, columns, width, leadingInset, cardWidth } =
    useDietMealGridPlan(2, mealReviewEditTarget);
  const wide = columns === 2;
  return (
    <View
      onLayout={({ nativeEvent }) => setMeasuredWidth(nativeEvent.layout.width)}
      testID="diet-review-meals"
    >
      <View
        style={[
          styles.grid,
          width !== undefined && { width, marginLeft: leadingInset },
        ]}
        testID="diet-review-meals-grid"
      >
        {drafts.map((draft, index) => {
          const before = drafts[index - 1];
          const canMerge = canMergeWithPrevious(drafts, index);
          const sameRow = wide && index % 2 === 1;
          const control =
            before && canMerge ? (
              <MealReviewEditButton
                action="merge"
                testID={`diet-review-merge-${index}`}
                disabled={disabled}
                onPress={() => onMerge(index, before, draft)}
              />
            ) : null;
          return (
            <Fragment key={draft.key}>
              {index > 0 ? (
                sameRow ? (
                  <View
                    style={styles.gutter}
                    testID={`diet-review-merge-gutter-${index}`}
                  >
                    {control}
                  </View>
                ) : (
                  <View
                    style={[
                      styles.break,
                      !control && styles.breakWithoutAction,
                    ]}
                    testID={`diet-review-merge-break-${index}`}
                  >
                    {control ? (
                      <View
                        style={[
                          styles.firstColumn,
                          cardWidth !== undefined && { width: cardWidth },
                        ]}
                      >
                        {control}
                      </View>
                    ) : null}
                  </View>
                )
              ) : null}
              <View
                style={[
                  styles.cardCell,
                  cardWidth !== undefined && { width: cardWidth },
                ]}
                testID={`diet-review-meal-cell-${index}`}
              >
                <MealReviewDraft
                  disabled={disabled}
                  draft={draft}
                  files={files}
                  index={index}
                  current={current}
                  onSplit={photoIndex => onSplit(index, draft, photoIndex)}
                />
                {before && !canMerge ? (
                  <DietNotice
                    notice={{ message: t('diet.error.photoLimit') }}
                  />
                ) : null}
              </View>
            </Fragment>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    maxWidth: '100%',
    alignItems: 'flex-end',
  },
  cardCell: {
    alignSelf: 'flex-start',
    width: '100%',
    maxWidth: dietMealCardMaximumWidth,
    minWidth: 0,
    gap: appSpacing.sm,
  },
  gutter: {
    width: mealReviewEditTarget,
    alignItems: 'center',
  },
  // Occupy the row break, but put only a single 44pt action over the next
  // leading card. Flex start follows layout direction in RTL.
  break: { width: '100%', alignItems: 'flex-start' },
  breakWithoutAction: { height: appSpacing.lg },
  firstColumn: { width: '100%', maxWidth: dietMealCardMaximumWidth },
});
