import { useEffect, useState } from 'react';
import {
  Image,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { appSpacing } from '../layout/appSpacing';
import type { MealPhotoFiles, MealPhotoStampResult } from './mealPhotoNative';
import { MealPhotoCapsule } from './MealPhotoCapsule';
import { MealPhotoView } from './MealPhotoView';

/**
 * One large photo in the meal detail (SPEC 3.4, DESIGN_SPEC 3.3 and 7). The stamped copy is
 * shown alone, with its time drawn into the pixels and no overlay. Until that copy has loaded,
 * or when it cannot be made, the clean display copy is shown with the on-screen time capsule,
 * so the photo always shows the time exactly once and never a stale stamped copy. The stamped
 * image loads invisibly over the display copy, and the same render that reveals it removes
 * the capsule, so both never show at once. Both images use `contain` so the stamped corner
 * is never cropped. The stamped file keeps its path when the time changes, so it is always
 * read past the image cache. A display copy that cannot be decoded drops the capsule too.
 */
export function MealDetailPhoto({
  photoId,
  files,
  stamp,
  stampKey,
  timestamp,
  onStampedShown,
  style,
  testID,
}: {
  readonly photoId: string;
  /** null while loading; undefined when the display file is missing. */
  readonly files: MealPhotoFiles | null | undefined;
  /** null while the stamped copy is being made or when it cannot be made. */
  readonly stamp: MealPhotoStampResult | null | undefined;
  /** What the stamped copy shows; a new key remounts the image so old pixels never stay. */
  readonly stampKey: string;
  /** The meal time in the on-screen format, for the fallback capsule. */
  readonly timestamp: string;
  /** Tells the pager whether this photo shows its stamped copy, for the VoiceOver hint. */
  readonly onStampedShown?: (photoId: string, shown: boolean) => void;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}) {
  const stampedUri = stamp?.status === 'ready' ? stamp.stamped : null;
  const version = stampedUri && `${stampKey}|${stampedUri}`;
  const [loaded, setLoaded] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // A display copy that cannot be decoded shows "사진을 찾을 수 없어요." with no time over it.
  const [displayFailed, setDisplayFailed] = useState<string | null>(null);
  const displayBroken = Boolean(files && displayFailed === files.display);
  const usable = files && stampedUri && version && failed !== version;
  const shown = Boolean(usable && loaded === version);
  useEffect(
    () => onStampedShown?.(photoId, shown),
    [onStampedShown, photoId, shown],
  );
  if (!files)
    return <MealPhotoView files={files} style={style} testID={testID} />;
  return (
    <View style={style} testID={testID}>
      <MealPhotoView
        files={files}
        onError={() => setDisplayFailed(files.display)}
        resizeMode="contain"
        style={StyleSheet.absoluteFill}
        testID={testID && `${testID}-display`}
        variant="display"
      />
      {usable ? (
        <Image
          accessibilityIgnoresInvertColors
          key={version}
          onError={() => setFailed(version)}
          onLoad={() => setLoaded(version)}
          resizeMode="contain"
          source={{ uri: stampedUri, cache: 'reload' }}
          style={[StyleSheet.absoluteFill, !shown && styles.hidden]}
          testID={testID && `${testID}-stamped`}
        />
      ) : null}
      {shown || displayBroken ? null : (
        <MealPhotoCapsule
          style={styles.time}
          testID={testID && `${testID}-time`}
          text={timestamp}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  hidden: { opacity: 0 },
  time: { bottom: appSpacing.md, left: appSpacing.md },
});
