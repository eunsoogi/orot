import { useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { t } from '../i18n';
import { AppText as Text } from '../layout/AppText';
import { PulsingSkeleton } from '../layout/PulsingSkeleton';
import { appColors } from '../layout/appColors';
import {
  MealPhotoDecodedAsset,
  type DecodedMealCardRequest,
} from './MealPhotoCardImage';
import type { MealPhotoFiles } from './mealPhotoNative';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

export { useMealPhotoFiles } from './useMealPhotoFiles';

export type MealPhotoDisplayStamp =
  | {
      readonly status: 'ready';
      readonly stamped: string;
      readonly version?: string;
    }
  | { readonly status: 'preparing' | 'missing' | 'failed' };

/**
 * One stored meal photo. A photo whose file is missing, for example right after a
 * restore, keeps its place with "사진을 찾을 수 없어요." (SPEC 10.1). A required
 * stamp never falls through to a clean or older cached display image.
 */
type MealPhotoViewProps = {
  /** null while loading; undefined when the file is missing. */
  readonly files: MealPhotoFiles | null | undefined;
  readonly variant?: 'thumbnail' | 'display';
  readonly decodedCard?: DecodedMealCardRequest;
  readonly onDecoded?: () => void;
  readonly stamp?: MealPhotoDisplayStamp;
  readonly animateLoading?: boolean;
  readonly resizeMode?: 'cover' | 'contain';
  /** Called when the file exists but cannot be decoded, so overlays can step aside. */
  readonly onError?: () => void;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
};

export function MealPhotoView(props: MealPhotoViewProps) {
  const { stamp, files, variant = 'thumbnail' } = props;
  const uri = stamp
    ? stamp.status === 'ready'
      ? stamp.stamped
      : undefined
    : files?.[variant];
  const key = JSON.stringify([
    uri,
    stamp?.status === 'ready' ? stamp.version : null,
  ]);
  return <MealPhotoDecodeAttempt key={key} {...props} uri={uri} />;
}

/** Shared spoken and visible placeholder wording; never derive a replacement image. */
export function mealPhotoPlaceholder(
  files: MealPhotoViewProps['files'],
  stamp: MealPhotoDisplayStamp | undefined,
  failed: boolean,
) {
  if (stamp?.status === 'preparing') return t('diet.photoStampLoading');
  if (!stamp && files === null) return undefined;
  return t(
    stamp?.status === 'failed' || (stamp !== undefined && failed)
      ? 'diet.photoStampDisplayFailed'
      : 'diet.photoMissing',
  );
}

function MealPhotoDecodeAttempt({
  files,
  stamp,
  animateLoading,
  decodedCard,
  onDecoded,
  resizeMode = 'cover',
  onError,
  style,
  testID,
  uri,
}: MealPhotoViewProps & { uri: string | undefined }) {
  const active = useRef(false);
  const [failed, setFailed] = useState(false);
  // Committed remounts get a new attempt even if a prior revision returns.
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  if (stamp?.status === 'preparing') {
    // Keep the same clipped photo frame; only the decorative fill pulses.
    return (
      <View
        accessible
        accessibilityLabel={t('diet.photoStampLoading')}
        accessibilityRole="progressbar"
        accessibilityState={{ busy: true }}
        accessibilityLiveRegion="polite"
        style={[styles.frame, styles.loading, style]}
        testID={testID}
      >
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <PulsingSkeleton
            animate={animateLoading}
            testID="diet-meal-photo-skeleton"
          >
            <View style={styles.skeletonFill} />
          </PulsingSkeleton>
        </View>
      </View>
    );
  }
  if (!uri || failed)
    return (
      <View style={[styles.frame, styles.missing, style]} testID={testID}>
        {mealPhotoPlaceholder(files, stamp, failed) ? (
          <Text style={styles.missingText}>
            {mealPhotoPlaceholder(files, stamp, failed)}
          </Text>
        ) : null}
      </View>
    );
  return (
    <View style={[styles.frame, style]} testID={testID}>
      <MealPhotoDecodedAsset
        card={decodedCard}
        stamped={stamp?.status === 'ready' ? stamp.version : undefined}
        uri={uri}
        reload={Boolean(stamp)}
        resizeMode={resizeMode}
        testID={testID ? testID + '-image' : undefined}
        ready={onDecoded}
        failed={() => {
          if (!active.current) return;
          active.current = false;
          setFailed(true);
          onDecoded?.();
          onError?.();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { overflow: 'hidden', backgroundColor: appColors.border },
  loading: { backgroundColor: appColors.surface },
  skeletonFill: { height: '100%', backgroundColor: appColors.border },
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
