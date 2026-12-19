import { useState, type ReactNode } from 'react';
import {
  StyleSheet,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type LayoutRectangle,
} from 'react-native';
import { floatingModalActionTarget } from './FloatingModalActionHeader';
import { appSpacing } from './appSpacing';

type Sample = {
  readonly bounds: LayoutRectangle;
  readonly window: string;
};

/** Prove an empty band using the unpadded viewport and the actual content.
 * The shared layout keeps that content centered even after removing clearance. */
export function useCenteredModalActionClearance() {
  const { width, height, fontScale } = useWindowDimensions();
  const window = `${width}:${height}:${fontScale}`;
  const [body, setBody] = useState<Sample>();
  const [content, setContent] = useState<Sample>();
  const fits = Boolean(
    body?.window === window &&
    content?.window === window &&
    Number.isFinite(body.bounds.width) &&
    body.bounds.width > 0 &&
    body.bounds.width === content.bounds.width &&
    Number.isFinite(body.bounds.height) &&
    Number.isFinite(content.bounds.height) &&
    content.bounds.height > 0 &&
    (body.bounds.height - content.bounds.height) / 2 >=
      floatingModalActionTarget + appSpacing.xs,
  );
  return {
    fits,
    onBodyLayout: (event: LayoutChangeEvent) =>
      setBody({ bounds: event.nativeEvent.layout, window }),
    onContentLayout: (event: LayoutChangeEvent) =>
      setContent({ bounds: event.nativeEvent.layout, window }),
  };
}

export function CenteredModalActionContent({
  children,
  onLayout,
  testID,
}: {
  readonly children: ReactNode;
  readonly onLayout: (event: LayoutChangeEvent) => void;
  readonly testID: string;
}) {
  return (
    <View style={styles.center}>
      <View style={styles.block} onLayout={onLayout} testID={testID}>
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, minWidth: 0, justifyContent: 'center' },
  block: { width: '100%', minWidth: 0, flexShrink: 0 },
});
