import { MEAL_LIMITS } from '@orot/domain';
import type { StoredMeal } from '@orot/storage';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { FullScreenPhotoViewer } from '../layout/FullScreenPhotoViewer';
import { useDietRepository } from './dietSession';
import { mealCardStyles } from './mealCardStyles';
import { MealDetailPhotoActions } from './MealDetailPhotoActions';
import { MealPhotoCarousel } from './MealPhotoCarousel';
import type { MealPhotoFiles } from './mealPhotoNative';
import { MealDetailPhotoPreview } from './MealDetailPhotoPreview';
import { useMealPhotoPager } from './useMealPhotoPager';
import { mealPhotoStampKey } from './mealPhotoStamps';
import { useMealPhotoStamps } from './useMealPhotoStamps';
import { mealPhotoPresentationStamp } from './mealPhotoPresentationStamp';
import { mealDetailPhotoStyles as styles } from './mealDetailPhotoStyles';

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
  readonly onRemove: (photoId: string, current: () => boolean) => void;
}) {
  const { photos } = stored;
  const pager = useMealPhotoPager(stored.meal.id, photos, currentOwner);
  const current = photos[pager.page];
  const remaining = MEAL_LIMITS.photosPerMeal - photos.length;
  const stampKey = current
    ? (mealPhotoStampKey(current, stored.meal) ?? null)
    : null;
  const selection = useRef({ photo: current, disabled });
  selection.current = { photo: current, disabled };
  const stamps = useMealPhotoStamps(useDietRepository(), stored, {
    photoId: current?.id,
    enabled: Boolean(stampKey && current && files?.[current.id]),
    current: currentOwner,
  });
  const selectedFile = current ? files?.[current.id] : undefined;
  const selectedStamp = current
    ? mealPhotoPresentationStamp(
        current,
        stored.meal,
        stamps,
        files === null ? null : selectedFile,
      )
    : undefined;
  const viewerUri = selectedStamp
    ? selectedStamp.status === 'ready'
      ? selectedStamp.stamped
      : undefined
    : selectedFile?.display;
  const [viewing, setViewing] = useState<{
    id: string;
    uri: string;
    stampKey: string | null;
  } | null>(null);
  const activeViewer =
    viewing &&
    currentOwner() &&
    current?.id === viewing.id &&
    viewerUri === viewing.uri &&
    viewing.stampKey === stampKey
      ? viewing
      : null;
  const selectedViewer = useRef(activeViewer);
  selectedViewer.current = activeViewer;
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
            style={[mealCardStyles.photoArea, styles.pager]}
            overlay={
              <MealDetailPhotoActions
                adding={adding}
                disabled={disabled}
                canAdd={remaining > 0}
                canRemove={Boolean(current)}
                onAdd={() => {
                  if (!selection.current.disabled && pager.isCurrent())
                    onAdd(remaining);
                }}
                onRemove={() => {
                  const admitted = () =>
                    pager.isCurrent() &&
                    !selection.current.disabled &&
                    selection.current.photo === current;
                  if (current && admitted()) onRemove(current.id, admitted);
                }}
              />
            }
            testID="diet-meal-photo-pager"
            renderPhoto={photo => {
              const file = files === null ? null : files[photo.id];
              const selected = current?.id === photo.id;
              const stamp = mealPhotoPresentationStamp(
                photo,
                stored.meal,
                selected ? stamps : undefined,
                file,
              );
              const uri = selected ? viewerUri : undefined;
              return (
                <MealDetailPhotoPreview
                  key={JSON.stringify([
                    photo.id,
                    uri,
                    stamp?.status === 'ready' ? stamp.version : stamp?.status,
                  ])}
                  photoId={photo.id}
                  file={file}
                  stamp={stamp}
                  uri={uri}
                  selected={selected}
                  index={pager.page}
                  count={photos.length}
                  onMove={pager.moveBy}
                  onOpen={() => {
                    if (!selected || !uri || !pager.isCurrent()) return;
                    setViewing({ id: photo.id, uri, stampKey });
                  }}
                />
              );
            }}
          />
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
            setViewing(previous =>
              previous === activeViewer ? null : previous,
            )
          }
          deletePhoto={
            disabled || adding
              ? undefined
              : {
                  label: t('diet.detail.removePhoto'),
                  onPress: () => {
                    const admitted = () =>
                      selectedViewer.current === activeViewer &&
                      !selection.current.disabled &&
                      pager.isCurrent();
                    if (admitted()) onRemove(activeViewer.id, admitted);
                  },
                }
          }
          imageCache={stampKey ? 'reload' : undefined}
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
