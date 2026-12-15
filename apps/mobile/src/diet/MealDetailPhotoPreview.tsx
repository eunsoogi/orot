import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { mealDetailPhotoStyles as styles } from './mealDetailPhotoStyles';
import type { MealPhotoFiles } from './mealPhotoNative';
import {
  MealPhotoView,
  mealPhotoPlaceholder,
  type MealPhotoDisplayStamp,
} from './MealPhotoView';

/** The keyed preview owns only its decode attempt and accessibility presentation. */
export function MealDetailPhotoPreview({
  photoId,
  file,
  stamp,
  uri,
  selected,
  index,
  count,
  onMove,
  onOpen,
}: {
  readonly photoId: string;
  readonly file: MealPhotoFiles | null | undefined;
  readonly stamp?: MealPhotoDisplayStamp;
  readonly uri?: string;
  readonly selected: boolean;
  readonly index: number;
  readonly count: number;
  readonly onMove: (amount: number) => void;
  readonly onOpen: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const loading = selected && stamp?.status === 'preparing';
  const canOpen = selected && Boolean(uri) && !failed;
  const position = t('diet.photoLabel', { index: index + 1, count });
  // The selected Pressable masks its child's label on iOS, including a missing image.
  const status =
    selected && !canOpen
      ? mealPhotoPlaceholder(file, stamp, failed)
      : undefined;
  const canPage = selected && count > 1;
  return (
    <Pressable
      accessible={selected}
      accessibilityElementsHidden={!selected}
      importantForAccessibility={selected ? 'yes' : 'no-hide-descendants'}
      accessibilityLabel={status ? `${position}. ${status}` : position}
      accessibilityHint={canOpen ? t('diet.detail.photoView') : undefined}
      accessibilityRole={canOpen ? 'button' : 'image'}
      accessibilityState={loading ? { busy: true } : undefined}
      accessibilityActions={
        canPage
          ? [
              { name: 'increment', label: t('diet.photoNext') },
              { name: 'decrement', label: t('diet.photoPrevious') },
            ]
          : undefined
      }
      onAccessibilityAction={
        canPage
          ? ({ nativeEvent }) => {
              if (nativeEvent.actionName === 'increment') onMove(1);
              if (nativeEvent.actionName === 'decrement') onMove(-1);
            }
          : undefined
      }
      onPress={canOpen ? onOpen : undefined}
      style={styles.photo}
      testID={`diet-meal-photo-open-${photoId}`}
    >
      <View
        style={StyleSheet.absoluteFill}
        testID={file ? `diet-meal-photo-${photoId}` : undefined}
      >
        <MealPhotoView
          files={file}
          variant="display"
          resizeMode="cover"
          animateLoading={selected}
          stamp={stamp}
          onError={() => setFailed(true)}
          style={StyleSheet.absoluteFill}
          testID={`diet-meal-photo-${photoId}${file ? '-display' : ''}`}
        />
      </View>
    </Pressable>
  );
}
