import {
  createContext,
  useContext,
  useLayoutEffect,
  useState,
  type ReactNode,
} from 'react';
import { View, type ViewProps } from 'react-native';
import { AppText } from '../layout/AppText';
import { appSpacing } from '../layout/appSpacing';
import { styles } from './ConversationScreen.styles';

type Geometry = {
  readonly setFrameTop: (top: number | null) => void;
  readonly setFieldTop: (top: number | null) => void;
  readonly setOccupied: (occupied: boolean) => void;
  /** Height from the field's bottom edge to the frame's, or 0 without a notice. */
  readonly setNoticeBand: (height: number) => void;
};

export const ComposerFieldGeometry = createContext<Geometry | null>(null);

/** The frame itself is a direct native child of the floating host overlay. */
export function ComposerFrame({ onLayout, ...props }: ViewProps) {
  const geometry = useContext(ComposerFieldGeometry);
  useLayoutEffect(() => () => geometry?.setFrameTop(null), [geometry]);
  return (
    <View
      {...props}
      onLayout={event => {
        geometry?.setFrameTop(event.nativeEvent.layout.y);
        onLayout?.(event);
      }}
    />
  );
}

/** Report the painted field, distinct from the card's outer retention inset. */
export function ComposerField({
  children,
  occupied,
}: {
  readonly children: ReactNode;
  readonly occupied: boolean;
}) {
  const geometry = useContext(ComposerFieldGeometry);
  useLayoutEffect(() => {
    // The old field offset cannot be reused on a status-row transition.
    geometry?.setOccupied(occupied);
    return () => geometry?.setFieldTop(null);
  }, [geometry, occupied]);
  return (
    <View
      style={styles.composerField}
      testID="rag-conversation-composer-field"
      onLayout={event => geometry?.setFieldTop(event.nativeEvent.layout.y)}
    >
      {children}
    </View>
  );
}

/** The standing notice below the field. It has no backing of its own: the
 * floating surface owns one for the whole pane, painted behind the field, and
 * needs the measured height because the text wraps and follows the text size. */
export function ComposerNotice({
  children,
  bottomInset,
}: {
  readonly children: string;
  /** The frame's bottom padding, kept clear below the notice. */
  readonly bottomInset: number;
}) {
  const geometry = useContext(ComposerFieldGeometry);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    geometry?.setNoticeBand(
      height > 0 ? appSpacing.xs + height + bottomInset : 0,
    );
  }, [geometry, height, bottomInset]);
  useLayoutEffect(() => () => geometry?.setNoticeBand(0), [geometry]);
  return (
    <AppText
      style={[styles.disclaimer, styles.composerDisclaimer]}
      onLayout={event => setHeight(event.nativeEvent.layout.height)}
    >
      {children}
    </AppText>
  );
}
