import { ActionSheetIOS, Alert, Linking } from 'react-native';
import { t } from '../i18n';
import type { AddPhotoSource } from './mealPhotoAdd';
import type { CameraStatus } from './mealPhotoNative';

/** System prompts for the 식단 tab. Each resolves once, even when the sheet is dismissed. */
export function chooseAddPhotoSource(
  camera: CameraStatus,
): Promise<AddPhotoSource | null> {
  // Devices without a camera only offer the album (SPEC 5.1).
  const sources: AddPhotoSource[] =
    camera === 'unavailable' ? ['album'] : ['camera', 'album'];
  const labels = sources.map(source =>
    source === 'camera' ? t('diet.takePhoto') : t('diet.pickFromAlbum'),
  );
  return new Promise(resolve => {
    ActionSheetIOS.showActionSheetWithOptions(
      {
        options: [...labels, t('diet.cancel')],
        cancelButtonIndex: labels.length,
      },
      index => resolve(sources[index] ?? null),
    );
  });
}

export function askForAnotherShot(taken: number): Promise<boolean> {
  return new Promise(resolve => {
    Alert.alert(
      t('diet.camera.takenTitle'),
      t('diet.camera.takenMessage', { count: taken }),
      [
        {
          text: t('diet.camera.done'),
          style: 'cancel',
          onPress: () => resolve(false),
        },
        { text: t('diet.camera.more'), onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

/** Camera access is off: offer Settings or the album instead. Resolves true for the album. */
export function explainCameraDenied(): Promise<boolean> {
  return new Promise(resolve => {
    Alert.alert(
      t('diet.camera.denied'),
      undefined,
      [
        {
          text: t('diet.cancel'),
          style: 'cancel',
          onPress: () => resolve(false),
        },
        {
          text: t('diet.openSettings'),
          onPress: () => {
            Linking.openSettings().catch(() => undefined);
            resolve(false);
          },
        },
        { text: t('diet.pickFromAlbum'), onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

/**
 * A camera shot or a single album photo could not be saved: offer to save the same photo again.
 * Resolves true for a retry. A camera shot exists nowhere else, so its cancel is spelled out.
 */
export function askToRetrySave(
  message: string,
  source: AddPhotoSource,
): Promise<boolean> {
  return new Promise(resolve => {
    Alert.alert(
      message,
      source === 'camera' ? t('diet.retry.cameraDiscard') : undefined,
      [
        {
          text: t('diet.cancel'),
          style: 'cancel',
          onPress: () => resolve(false),
        },
        { text: t('diet.retry'), onPress: () => resolve(true) },
      ],
      // Only a button answers: dismissing must not discard a photo by accident.
      { cancelable: false },
    );
  });
}

export function confirmMealDeletion(): Promise<boolean> {
  return confirmDestructiveMealAction(
    t('diet.detail.deleteConfirm'),
    t('diet.detail.deleteConfirmMessage'),
  );
}

export function confirmMealPhotoRemoval(): Promise<boolean> {
  return confirmDestructiveMealAction(t('diet.detail.removePhotoConfirm'));
}

/** A count is part of the approval; a multi-delete is final unlike the single-meal undo slot. */
export function confirmSelectedMealDeletion(count: number): Promise<boolean> {
  return confirmDestructiveMealAction(
    t('diet.export.deleteConfirm', { count }),
    t(
      count === 1
        ? 'diet.detail.deleteConfirmMessage'
        : 'diet.export.deleteConfirmFinal',
    ),
  );
}

function confirmDestructiveMealAction(
  title: string,
  message?: string,
): Promise<boolean> {
  return new Promise(resolve => {
    Alert.alert(
      title,
      message,
      [
        {
          text: t('diet.cancel'),
          style: 'cancel',
          onPress: () => resolve(false),
        },
        {
          text: t('diet.detail.deleteAction'),
          style: 'destructive',
          onPress: () => resolve(true),
        },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

/** The once-only notice before the first export (SPEC 4.4). Resolves true for "계속". */
export function confirmFirstExport(): Promise<boolean> {
  return new Promise(resolve => {
    Alert.alert(
      t('diet.export.firstNotice'),
      undefined,
      [
        {
          text: t('diet.cancel'),
          style: 'cancel',
          onPress: () => resolve(false),
        },
        { text: t('diet.export.continue'), onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

/**
 * Tells the person the meals are stored, with one line about the menu analysis when it ran
 * (SPEC 7.2). Resolves when the alert closes, so the caller returns to the 식단 list only
 * after the person has seen the result.
 */
export function announceMealsSaved(
  count: number,
  summary?: string,
): Promise<void> {
  return new Promise(resolve => {
    Alert.alert(
      t('diet.review.savedCountTitle', { count }),
      summary,
      [{ text: t('diet.review.savedConfirm'), onPress: () => resolve() }],
      { cancelable: true, onDismiss: () => resolve() },
    );
  });
}
