import { MEAL_LIMITS } from '@orot/domain';
import type { StoredMeal } from '@orot/storage';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { FullScreenPhotoViewer } from '../layout/FullScreenPhotoViewer';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';
import { useDietRepository } from './dietSession';
import { formatMealTimestamp } from './dietFormat';
import { MealPhotoCarousel } from './MealPhotoCarousel';
import type { MealPhotoFiles } from './mealPhotoNative';
import { MealPhotoView } from './MealPhotoView';
import { useMealPhotoPager } from './useMealPhotoPager';
import { mealPhotoStampKey } from './mealPhotoStamps';
import { useMealPhotoStamps } from './useMealPhotoStamps';

export function MealDetailPhotos({
  stored,
  files,
  disabled,
  adding,
  currentOwner,
  onAdd,
  onRemove,
}: {
  readonly stored: StoredMeal;
  readonly files: Record<string, MealPhotoFiles> | null;
  readonly disabled: boolean;
  readonly adding: boolean;
  readonly currentOwner: () => boolean;
  readonly onAdd: (remaining: number) => void;
  readonly onRemove: (photoId: string) => void;
}) {
  const { photos } = stored;
  const pager = useMealPhotoPager(stored.meal.id, photos, currentOwner);
  const current = photos[pager.page];
  const remaining = MEAL_LIMITS.photosPerMeal - photos.length;
  const [managing, setManaging] = useState(false);
  const stamps = useMealPhotoStamps(useDietRepository(), stored);
  const stampKey = mealPhotoStampKey(stored.meal);
  const [viewing, setViewing] = useState<{
    id: string;
    display: string;
    uri: string;
    stampKey: string;
  } | null>(null);
  const activeViewer =
    viewing &&
    currentOwner() &&
    current?.id === viewing.id &&
    files?.[viewing.id]?.display === viewing.display &&
    viewing.stampKey === stampKey
      ? viewing
      : null;
  useEffect(() => {
    if (viewing && !activeViewer) setViewing(null);
  }, [activeViewer, viewing]);
  const addAction = (
    <AppButton
      busy={adding}
      disabled={disabled || remaining <= 0}
      onPress={() => onAdd(remaining)}
      size="compact"
      testID="diet-meal-add-photo"
      title={t('diet.detail.addPhoto')}
      variant="text"
    />
  );
  return (
    <View style={styles.section} testID="diet-meal-photos">
      {photos.length > 0 ? (
        <>
          <MealPhotoCarousel
            photos={photos}
            pager={pager}
            style={styles.pager}
            testID="diet-meal-photo-pager"
            renderPhoto={photo => {
              const file = files === null ? null : files[photo.id];
              const uri = file?.display;
              const selected = current?.id === photo.id;
              const label = t('diet.photoLabel', {
                index: pager.page + 1,
                count: photos.length,
              });
              return (
                <Pressable
                  accessibilityElementsHidden={!selected}
                  importantForAccessibility={
                    selected ? 'yes' : 'no-hide-descendants'
                  }
                  accessibilityLabel={label}
                  accessibilityHint={
                    uri ? t('diet.detail.photoView') : undefined
                  }
                  accessibilityRole={uri ? 'button' : 'image'}
                  accessibilityActions={
                    photos.length > 1
                      ? [
                          { name: 'increment', label: t('diet.photoNext') },
                          { name: 'decrement', label: t('diet.photoPrevious') },
                        ]
                      : undefined
                  }
                  onAccessibilityAction={({ nativeEvent }) => {
                    if (nativeEvent.actionName === 'increment') pager.moveBy(1);
                    if (nativeEvent.actionName === 'decrement')
                      pager.moveBy(-1);
                  }}
                  onPress={() => {
                    if (!selected || !uri || !pager.isCurrent()) return;
                    const stamp = stamps.results?.[photo.id];
                    setViewing({
                      id: photo.id,
                      display: uri,
                      uri: stamp?.status === 'ready' ? stamp.stamped : uri,
                      stampKey,
                    });
                  }}
                  style={styles.photo}
                  testID={`diet-meal-photo-open-${photo.id}`}
                >
                  <View
                    style={StyleSheet.absoluteFill}
                    testID={file ? `diet-meal-photo-${photo.id}` : undefined}
                  >
                    <MealPhotoView
                      files={file}
                      variant="display"
                      resizeMode="contain"
                      style={StyleSheet.absoluteFill}
                      testID={`diet-meal-photo-${photo.id}${file ? '-display' : ''}`}
                    />
                  </View>
                </Pressable>
              );
            }}
          />
          <AppButton
            title={t('diet.detail.photoManage')}
            variant="text"
            size="compact"
            disabled={disabled}
            accessibilityState={{ expanded: managing }}
            onPress={() => setManaging(value => !value)}
            testID="diet-meal-photo-manage"
          />
          {managing ? (
            <View style={styles.manage}>
              {current ? (
                <Text style={appTypography.footnote}>
                  {t(
                    current.timeSource === 'imported'
                      ? 'diet.detail.photoImportedTime'
                      : 'diet.detail.photoCaptureTime',
                    {
                      time: formatMealTimestamp(
                        current.capturedAt,
                        current.utcOffsetMinutes,
                      ),
                    },
                  )}
                </Text>
              ) : null}
              <View style={styles.actions}>
                {addAction}
                {current ? (
                  <AppButton
                    disabled={disabled}
                    onPress={() => onRemove(current.id)}
                    size="compact"
                    testID="diet-meal-remove-photo"
                    title={t('diet.detail.removePhoto')}
                    variant="text"
                  />
                ) : null}
              </View>
              {stamps.slow ? (
                <Text
                  accessibilityLiveRegion="polite"
                  style={styles.hint}
                  testID="diet-meal-stamp-preparing"
                >
                  {t('diet.photoStampPreparing')}
                </Text>
              ) : null}
              {remaining <= 0 ? (
                <Text style={styles.hint}>{t('diet.error.photoLimit')}</Text>
              ) : null}
            </View>
          ) : null}
        </>
      ) : (
        addAction
      )}
      {activeViewer ? (
        <FullScreenPhotoViewer
          photoURI={activeViewer.uri}
          onClose={() =>
            setViewing(previous =>
              previous === activeViewer ? null : previous,
            )
          }
          onError={() =>
            setViewing(previous => {
              if (previous !== activeViewer) return previous;
              return previous.uri !== previous.display
                ? { ...previous, uri: previous.display }
                : null;
            })
          }
          closeLabel={t('diet.cancel')}
          imageLabel={t('diet.photoLabel', {
            index: pager.page + 1,
            count: photos.length,
          })}
          testID="diet-meal-photo-viewer"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: appSpacing.xs },
  pager: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.card,
    overflow: 'hidden',
    width: '100%',
    height: 116,
  },
  photo: { width: '100%', height: '100%' },
  manage: { gap: appSpacing.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.sm },
  hint: { ...appTypography.footnote, color: appColors.secondary },
});
