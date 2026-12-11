import { useEffect, useState } from 'react';
import {
  Image,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { t } from '../i18n';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import type { DietRepository } from './dietRepository';
import { useDietSession } from './dietSession';
import type { MealPhotoFiles } from './mealPhotoNative';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

/**
 * Loads display URLs for the given photo ids; missing files are absent from the map.
 * The lookup runs again after every stored change (session revision), not only when the
 * ids change, so the screen always reflects the files that exist now (#3247).
 */
export function useMealPhotoFiles(
  repository: DietRepository,
  ids: readonly string[],
  enabled = true,
): Record<string, MealPhotoFiles> | null {
  const [found, setFound] = useState<{
    repository: DietRepository;
    key: string;
    files: Record<string, MealPhotoFiles>;
  }>();
  const [{ revision }] = useDietSession();
  const key = ids.join(',');
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    repository
      .photoFiles(key ? key.split(',') : [])
      .then(files => current && setFound({ repository, key, files }))
      // A failed lookup shows the missing-photo placeholder; the record stays readable.
      .catch(() => current && setFound({ repository, key, files: {} }));
    return () => {
      current = false;
    };
  }, [repository, key, revision, enabled]);
  return enabled && found?.repository === repository && found.key === key
    ? found.files
    : null;
}

/**
 * One stored meal photo. A photo whose file is missing, for example right after a
 * restore, keeps its place with "사진을 찾을 수 없어요." (SPEC 10.1). Cards crop with
 * `cover`; the meal detail uses `contain` so no corner, and no stamped time, is cut off.
 */
export function MealPhotoView({
  files,
  variant = 'thumbnail',
  resizeMode = 'cover',
  onError,
  style,
  testID,
}: {
  /** null while loading; undefined when the file is missing. */
  readonly files: MealPhotoFiles | null | undefined;
  readonly variant?: 'thumbnail' | 'display';
  readonly resizeMode?: 'cover' | 'contain';
  /** Called when the file exists but cannot be decoded, so overlays can step aside. */
  readonly onError?: () => void;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}) {
  const uri = files?.[variant];
  // A load failure belongs to one URI; a new lookup result gets a fresh attempt.
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const failed = uri !== undefined && failedUri === uri;
  if (!uri || failed)
    return (
      <View style={[styles.frame, styles.missing, style]} testID={testID}>
        {files !== null ? (
          <Text style={styles.missingText}>{t('diet.photoMissing')}</Text>
        ) : null}
      </View>
    );
  return (
    <View style={[styles.frame, style]} testID={testID}>
      <Image
        accessibilityIgnoresInvertColors
        onError={() => {
          setFailedUri(uri);
          onError?.();
        }}
        resizeMode={resizeMode}
        source={{ uri }}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { overflow: 'hidden', backgroundColor: appColors.border },
  missing: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: appSpacing.md,
  },
  // Secondary text on the border fill is 4.43:1 in dark mode; body text keeps 4.5:1.
  missingText: {
    color: appColors.text,
    fontSize: appFontSizes.subhead,
    textAlign: 'center',
  },
});
