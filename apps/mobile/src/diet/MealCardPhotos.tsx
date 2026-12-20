import { View } from 'react-native';
import { t } from '../i18n';
import { AppText as Text } from '../layout/AppText';
import { formatMealTimestamp } from './dietFormat';
import { mealCardStyles as styles } from './mealCardStyles';
import type { MealPhotoFiles } from './mealPhotoNative';
import { MealPhotoCapsule } from './MealPhotoCapsule';
import { MealPhotoCarousel } from './MealPhotoCarousel';
import { MealPhotoView, type MealPhotoDisplayStamp } from './MealPhotoView';
import type { useMealPhotoPager } from './useMealPhotoPager';

type Photo = { readonly id: string };

/** The exact Diet card media surface, also usable with a local draft's photos.
 * Only already-issued thumbnails cross this boundary; it runs no file lookup. */
export function MealCardPhotos({
  meal,
  photos,
  files,
  pager,
  selected,
  onDragStart,
  stampForPhoto,
  animateLoading = true,
  decodedScope,
  decodePolicy,
  onDecoded,
}: {
  readonly meal?: {
    readonly occurredAt: string;
    readonly utcOffsetMinutes: number;
  };
  readonly photos: readonly Photo[];
  readonly files: Record<string, MealPhotoFiles> | null;
  readonly pager: ReturnType<typeof useMealPhotoPager>;
  readonly selected?: boolean;
  readonly onDragStart?: () => void;
  readonly animateLoading?: boolean;
  readonly decodedScope?: string;
  readonly decodePolicy?: 'cached-only' | 'measured';
  readonly onDecoded?: (id: string) => void;
  readonly stampForPhoto?: (id: string) => MealPhotoDisplayStamp | undefined;
}) {
  return (
    <MealPhotoCarousel
      accessibility={{
        accessibilityElementsHidden: true,
        importantForAccessibility: 'no-hide-descendants',
      }}
      onDragStart={onDragStart}
      photos={photos}
      pager={pager}
      style={styles.photoArea}
      testID="diet-meal-card-photo-area"
      scrollTestID="diet-meal-card-pager"
      renderPhoto={photo => (
        <MealPhotoView
          onDecoded={() => onDecoded?.(photo.id)}
          decodedCard={
            decodedScope
              ? { id: photo.id, scope: decodedScope, decodePolicy }
              : undefined
          }
          files={files === null ? null : files[photo.id]}
          style={styles.photoArea}
          stamp={stampForPhoto?.(photo.id)}
          animateLoading={animateLoading && photos[pager.page]?.id === photo.id}
        />
      )}
      overlay={
        <>
          {!stampForPhoto && meal ? (
            <MealPhotoCapsule
              style={styles.timestamp}
              testID="diet-meal-card-time"
              text={formatMealTimestamp(meal.occurredAt, meal.utcOffsetMinutes)}
            />
          ) : null}
          {selected ? (
            <View style={styles.selectedBadge} testID="diet-meal-card-selected">
              <Text style={styles.selectedText}>
                {t('diet.export.selected')}
              </Text>
            </View>
          ) : null}
        </>
      }
    />
  );
}
