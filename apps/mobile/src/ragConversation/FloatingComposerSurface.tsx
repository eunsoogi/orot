import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { ComposerFieldGeometry } from './ComposerField';
import {
  ConversationJumpHost,
  type ConversationJumpControl,
} from './HostedConversationJumpToLatest';
import { ConversationJumpToLatest } from './ConversationJumpToLatest';
import { StyleSheet, View } from 'react-native';
import { pageHeadingHorizontalInset } from '../layout/pageHeadingPresentation';
import { useFloatingIdentityInset } from '../assistantAppearance/FloatingIdentityInset';

const ComposerInset = createContext({ height: 0, passiveTop: 0 });
export const useFloatingComposerInset = () => useContext(ComposerInset).height;
export const useFloatingComposerPassiveTop = () =>
  useContext(ComposerInset).passiveTop;

/** Float over the transcript while reserving exactly the mounted controls' height for its final items. */
export function FloatingComposerSurface({
  children,
  composer,
  composerCompanion,
  docked = false,
  onDockLayout,
}: {
  children: ReactNode;
  composer?: ReactNode;
  composerCompanion?: ReactNode;
  docked?: boolean;
  onDockLayout?: (height: number) => void;
}) {
  const identityHeight = useFloatingIdentityInset();
  const [viewportHeight, setViewportHeight] = useState<number | null>(null);
  const [height, setHeight] = useState<number | null>(null);
  const [frameTop, setFrameTop] = useState<number | null>(null);
  const [fieldTop, setFieldTop] = useState<number | null>(null);
  const [occupied, setOccupied] = useState(false);
  const [jump, setJump] = useState<ConversationJumpControl | null>(null);
  const geometry = useMemo(
    () => ({ setFrameTop, setFieldTop, setOccupied }),
    [],
  );
  // A preceding native sibling (e.g. selected recording) consumes real space.
  // Only move into the composer's passive top padding, never onto occupied rows.
  const canUseField = !occupied && frameTop === 0 && fieldTop !== null;
  const anchor =
    height === null
      ? 0
      : height - (canUseField ? Math.min(height, Math.max(0, fieldTop)) : 0);
  // A real flex sibling already reserves its native viewport; do not add a second spacer.
  const reservedHeight = composer && !docked ? (height ?? 0) : 0;
  const clearance = useMemo(
    () => ({
      height: reservedHeight,
      passiveTop: Math.max(0, reservedHeight - anchor),
    }),
    [reservedHeight, anchor],
  );
  // The assistant profile paints above the reading surface. Keep the companion
  // inside the measured gap so the profile cannot cover its caption or photos.
  const companionHeight =
    viewportHeight === null || height === null
      ? 0
      : Math.max(0, viewportHeight - height - identityHeight);
  return (
    <View
      style={styles.surface}
      testID="conversation-floating-composer-surface"
      onLayout={
        composerCompanion
          ? event => setViewportHeight(event.nativeEvent.layout.height)
          : undefined
      }
    >
      <ComposerInset.Provider value={clearance}>
        <ConversationJumpHost.Provider value={composer ? setJump : null}>
          {children}
        </ConversationJumpHost.Provider>
      </ComposerInset.Provider>
      <View
        pointerEvents="box-none"
        style={docked ? styles.docked : styles.overlay}
        testID="conversation-floating-composer-overlay"
        onLayout={event => {
          const nextHeight = event.nativeEvent.layout.height;
          setHeight(nextHeight);
          onDockLayout?.(nextHeight);
        }}
      >
        <ComposerFieldGeometry.Provider value={geometry}>
          {composer}
        </ComposerFieldGeometry.Provider>
      </View>
      {composerCompanion && height !== null && companionHeight > 0 ? (
        // Keep this native owner inside the viewport, not outside the dock's
        // bounds. Fabric may paint overflow without exposing its hit targets.
        <View
          pointerEvents="box-none"
          testID="conversation-composer-companion"
          style={[
            styles.companion,
            { bottom: height, maxHeight: companionHeight },
          ]}
        >
          {composerCompanion}
        </View>
      ) : null}
      {composer && jump ? (
        <ConversationJumpToLatest
          key={jump.sessionId}
          visible={jump.visible && height !== null}
          bottom={anchor}
          onPress={jump.onPress}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  surface: { flex: 1, minHeight: 0, minWidth: 0 },
  overlay: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  docked: { flexShrink: 0 },
  companion: {
    position: 'absolute',
    right: pageHeadingHorizontalInset,
    maxWidth: '85%',
  },
});
