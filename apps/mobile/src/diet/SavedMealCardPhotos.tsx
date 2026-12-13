import type { StoredMeal } from '@orot/storage';
import { View } from 'react-native';
import type { DietRepository } from './dietRepository';
import { MealCardPhotos } from './MealCardPhotos';
import { mealPhotoPresentationStamp } from './mealPhotoPresentationStamp';
import { mealPhotoStampRequest } from './mealPhotoStamps';
import type { MealPhotoFiles } from './mealPhotoNative';
import { useMealCardStampViewport } from './useMealCardStampViewport';
import type { useMealPhotoPager } from './useMealPhotoPager';
import { useMealPhotoStamps } from './useMealPhotoStamps';

type Props = {
  repository: DietRepository | undefined;
  stored: StoredMeal;
  files: Record<string, MealPhotoFiles> | null;
  pager: ReturnType<typeof useMealPhotoPager>;
  selected?: boolean;
  current: (() => boolean) | undefined;
  onDragStart: () => void;
};

export function MealCardMedia(props: Props) {
  if (props.repository && props.current) {
    return (
      <SavedMealCardPhotos
        {...props}
        repository={props.repository}
        current={props.current}
      />
    );
  }
  return (
    <MealCardPhotos
      meal={props.stored.meal}
      photos={props.stored.photos}
      files={props.files}
      pager={props.pager}
      selected={props.selected}
      onDragStart={props.onDragStart}
    />
  );
}

function SavedMealCardPhotos({
  repository,
  stored,
  files,
  pager,
  selected,
  current,
  onDragStart,
}: {
  repository: DietRepository;
  stored: StoredMeal;
  files: Record<string, MealPhotoFiles> | null;
  pager: ReturnType<typeof useMealPhotoPager>;
  selected?: boolean;
  current: () => boolean;
  onDragStart: () => void;
}) {
  const viewport = useMealCardStampViewport(current);
  const currentPhoto = stored.photos[pager.page];
  const photoId = currentPhoto?.id;
  const stamps = useMealPhotoStamps(repository, stored, {
    photoId,
    enabled: Boolean(
      currentPhoto &&
      mealPhotoStampRequest(currentPhoto) &&
      files?.[currentPhoto.id] &&
      viewport.visible,
    ),
    current: viewport.isCurrent,
  });
  return (
    <View
      collapsable={false}
      onLayout={viewport.onLayout}
      ref={viewport.ref}
      testID="diet-meal-stamp-viewport"
    >
      <MealCardPhotos
        meal={stored.meal}
        photos={stored.photos}
        files={files}
        pager={pager}
        selected={selected}
        onDragStart={onDragStart}
        stampForPhoto={id => {
          const photo = stored.photos.find(candidate => candidate.id === id);
          return photo
            ? mealPhotoPresentationStamp(
                photo,
                photoId === id ? stamps : undefined,
                files === null ? null : files[id],
              )
            : undefined;
        }}
      />
    </View>
  );
}
