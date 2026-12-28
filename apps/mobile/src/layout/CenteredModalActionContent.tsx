import { useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import {
  StyleSheet,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type LayoutRectangle,
} from 'react-native';
import { topActionClearance } from './floatingTopActionGeometry';

type Sample = {
  readonly bounds: LayoutRectangle;
  readonly window: string;
};

/** Prove that the buttons are free using the unpadded viewport and the actual content.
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
      topActionClearance(fontScale),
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
  contentTop,
  onLayout,
  contentRef,
  testID,
}: {
  readonly children: ReactNode;
  /** Set when the centred content would be under the buttons. */
  readonly contentTop?: number;
  readonly onLayout: (event: LayoutChangeEvent) => void;
  readonly contentRef?: Ref<ComponentRef<typeof View>>;
  readonly testID: string;
}) {
  return (
    <View
      style={[
        styles.center,
        contentTop !== undefined && { paddingTop: contentTop },
      ]}
    >
      <View
        ref={contentRef}
        collapsable={contentRef ? false : undefined}
        style={styles.block}
        onLayout={onLayout}
        testID={testID}
      >
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, minWidth: 0, justifyContent: 'center' },
  block: { width: '100%', minWidth: 0, flexShrink: 0 },
});
