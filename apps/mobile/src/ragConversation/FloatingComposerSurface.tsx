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
import { focusedContentColumn } from '../layout/reportReadingLayout';

const ComposerInset = createContext({ height: 0, passiveTop: 0 });
export const useFloatingComposerInset = () => useContext(ComposerInset).height;
export const useFloatingComposerPassiveTop = () =>
  useContext(ComposerInset).passiveTop;

/** Float over the transcript while reserving exactly the mounted controls' height for its final items. */
export function FloatingComposerSurface({
  children,
  composer,
  docked = false,
  hideComposer = false,
  onDockLayout,
}: {
  children: ReactNode;
  composer?: ReactNode;
  docked?: boolean;
  hideComposer?: boolean;
  onDockLayout?: (height: number) => void;
}) {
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
  const reservedHeight =
    composer && !docked && !hideComposer ? (height ?? 0) : 0;
  const clearance = useMemo(
    () => ({
      height: reservedHeight,
      passiveTop: Math.max(0, reservedHeight - anchor),
    }),
    [reservedHeight, anchor],
  );
  return (
    <View
      style={styles.surface}
      testID="conversation-floating-composer-surface"
    >
      <ComposerInset.Provider value={clearance}>
        <ConversationJumpHost.Provider value={composer ? setJump : null}>
          {children}
        </ConversationJumpHost.Provider>
      </ComposerInset.Provider>
      <View
        pointerEvents="box-none"
        style={[
          docked ? styles.docked : styles.overlay,
          hideComposer && styles.hidden,
        ]}
        testID="conversation-floating-composer-overlay"
        onLayout={event => {
          const nextHeight = event.nativeEvent.layout.height;
          setHeight(nextHeight);
          onDockLayout?.(nextHeight);
        }}
      >
        <ComposerFieldGeometry.Provider value={geometry}>
          {composer != null ? (
            // The dock already belongs to the route's content or transcript lane.
            <View
              pointerEvents="box-none"
              style={focusedContentColumn}
              testID="conversation-composer-content-column"
            >
              {composer}
            </View>
          ) : null}
        </ComposerFieldGeometry.Provider>
      </View>
      {composer && jump && !hideComposer ? (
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
  hidden: { display: 'none' },
  surface: { flex: 1, minHeight: 0, minWidth: 0 },
  overlay: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  docked: { flexShrink: 0 },
});
