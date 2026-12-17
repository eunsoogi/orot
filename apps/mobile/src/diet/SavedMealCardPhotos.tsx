import { useLayoutEffect, useState } from 'react';
import type { StoredMeal } from '@orot/storage';
import { View } from 'react-native';
import type { DietRepository } from './dietRepository';
import { MealCardPhotos } from './MealCardPhotos';
import { mealPhotoPresentationStamp } from './mealPhotoPresentationStamp';
import { mealPhotoStampRequest } from './mealPhotoStamps';
import type { MealPhotoFiles } from './mealPhotoNative';
import { useMealCardStampViewport } from './useMealCardStampViewport';
import type { useMealPhotoPager } from './useMealPhotoPager';
import type { MealCardCacheScope } from './useRecentDietDays';
import { useMealCardStamp } from './useMealCardStamp';

type Props = {
  repository: DietRepository | undefined;
  stored: StoredMeal;
  files: Record<string, MealPhotoFiles> | null;
  pager: ReturnType<typeof useMealPhotoPager>;
  selected?: boolean;
  stampRetention?: MealCardCacheScope;
  retainSettled?: () => boolean;
  onPhotoReadiness?: (ready: boolean) => void;
  current: (() => boolean) | undefined;
  onDragStart: () => void;
  onPhotoLoading: (loading: boolean) => void;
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
  stampRetention,
  retainSettled,
  onPhotoReadiness,
  current,
  onDragStart,
  onPhotoLoading,
}: {
  repository: DietRepository;
  stored: StoredMeal;
  files: Record<string, MealPhotoFiles> | null;
  pager: ReturnType<typeof useMealPhotoPager>;
  selected?: boolean;
  stampRetention?: MealCardCacheScope;
  retainSettled?: () => boolean;
  onPhotoReadiness?: (ready: boolean) => void;
  current: () => boolean;
  onDragStart: () => void;
  onPhotoLoading: (loading: boolean) => void;
}) {
  const viewport = useMealCardStampViewport(current);
  const currentPhoto = stored.photos[pager.page];
  const photoId = currentPhoto?.id;
  const request = currentPhoto
    ? mealPhotoStampRequest(currentPhoto, stored.meal)
    : undefined;
  const warmStamp =
    request &&
    stampRetention?.cache.warmStamp({
      repository,
      revision: stampRetention.revision,
      date: stampRetention.day,
      mealId: stored.meal.id,
      photoId: request.id,
      stamp: request.key,
      current,
    });
  const stamps = useMealCardStamp(repository, {
    request,
    enabled: Boolean(
      currentPhoto &&
      (files === null || files[currentPhoto.id]) &&
      viewport.visible,
    ),
    current: viewport.isCurrent,
    retention: stampRetention?.cache,
    retainSettled,
    warmStamp,
    warmCurrent: current,
  });
  const currentStamp = currentPhoto
    ? mealPhotoPresentationStamp(
        currentPhoto,
        stored.meal,
        stamps,
        stamps.results || files === null ? null : files[currentPhoto.id],
      )
    : undefined;
  const loading = currentStamp?.status === 'preparing';
  const [decoded, setDecoded] = useState<string>();
  const stampVersion =
    currentStamp?.status === 'ready' ? currentStamp.version : undefined;
  const requestedDecode =
    stampVersion ??
    (photoId && !currentStamp ? files?.[photoId]?.thumbnail : undefined);
  // Only a measured, non-visible card may be ignored. Newly visible photos
  // cancel optional adjacent work until their own decode settles.
  const settled =
    viewport.measured &&
    (!viewport.visible ||
      !currentPhoto ||
      currentStamp?.status === 'missing' ||
      currentStamp?.status === 'failed' ||
      (requestedDecode
        ? decoded === requestedDecode
        : !currentStamp && files !== null));
  useLayoutEffect(() => {
    onPhotoReadiness?.(settled);
    return () => onPhotoReadiness?.(false);
  }, [onPhotoReadiness, settled]);
  // Carousel children are hidden to VoiceOver; the grouped card owns status.
  useLayoutEffect(() => {
    onPhotoLoading(loading);
    return () => onPhotoLoading(false);
  }, [loading, onPhotoLoading]);
  return (
    <View
      collapsable={false}
      onLayout={viewport.onLayout}
      ref={viewport.ref}
      testID="diet-meal-stamp-viewport"
    >
      <MealCardPhotos
        photos={stored.photos}
        files={files}
        pager={pager}
        selected={selected}
        animateLoading={viewport.visible}
        decodedScope={stampRetention?.cache.scope}
        decodePolicy={
          viewport.visible && viewport.isCurrent() ? 'measured' : 'cached-only'
        }
        onDecoded={id => {
          if (id === photoId) setDecoded(requestedDecode);
        }}
        onDragStart={onDragStart}
        stampForPhoto={id => {
          if (id === photoId) return currentStamp;
          const photo = stored.photos.find(candidate => candidate.id === id);
          return photo
            ? mealPhotoPresentationStamp(
                photo,
                stored.meal,
                undefined,
                files === null ? null : files[id],
              )
            : undefined;
        }}
      />
    </View>
  );
}
