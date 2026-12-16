import {
  ClassificationProgressRing,
  classificationProgressLabel,
  type ClassificationProgressRingProps,
} from './ClassificationProgressRing';
import { useState, type ReactNode } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { AppText } from '../layout/AppText';
import {
  classificationCircleGeometry,
  type classificationDockGeometry,
  ClassificationCircleSlot,
} from './ClassificationCircle';
import { appFontSizes } from '../layout/appTypography';

export type Stage = 'confirmation' | 'progress' | 'results';
type ProgressRing = Pick<
  ClassificationProgressRingProps,
  'accessibilityLabel' | 'mode' | 'testIDPrefix'
>;
export interface ClassificationMovingProgressProps {
  readonly stage: Stage;
  readonly classified: number;
  readonly total: number;
  readonly saving: boolean | 'checking';
  readonly onRestart?: () => void;
  readonly progressRing?: ProgressRing;
  readonly children?: (
    dock: ReturnType<typeof classificationDockGeometry>,
    interactive: boolean,
  ) => ReactNode;
}

/** Counts validated classifications, never time or predicted model completion. */
export function ClassificationProgress({
  classified,
  total,
  saving,
}: {
  readonly classified: number;
  readonly total: number;
  readonly saving: boolean | 'checking';
}) {
  const window = useWindowDimensions();
  const [bounds, setBounds] = useState({
    width: window.width,
    height: window.height,
  });
  const { width, height } = bounds;
  const geometry = classificationCircleGeometry(
    width,
    height,
    window.fontScale,
  );
  const { size, captionTop } = geometry;
  return (
    <View
      style={styles.content}
      testID="medical-appointment-progress"
      onLayout={event => {
        const { width: nextWidth, height: nextHeight } =
          event.nativeEvent.layout;
        setBounds(old =>
          old.width === nextWidth && old.height === nextHeight
            ? old
            : { width: nextWidth, height: nextHeight },
        );
      }}
    >
      <ClassificationCircleSlot {...geometry}>
        <ClassificationProgressRing
          classified={classified}
          total={total}
          saving={saving}
          size={size}
        />
      </ClassificationCircleSlot>
      <ClassificationProgressCaption
        saving={saving}
        top={captionTop}
        height={height}
        fontScale={window.fontScale}
      />
    </View>
  );
}
export { ClassificationProgressRing } from './ClassificationProgressRing';

export function ClassificationProgressCaption({
  saving,
  top,
  height,
  fontScale,
}: {
  readonly saving: boolean | 'checking';
  readonly top: number;
  readonly height: number;
  readonly fontScale: number;
}) {
  return height - top >= fontScale * 20 ? (
    <AppText accessibilityLiveRegion="polite" style={[styles.label, { top }]}>
      {classificationProgressLabel(saving)}
    </AppText>
  ) : null;
}

const styles = StyleSheet.create({
  content: { flex: 1, width: '100%', minHeight: 0 },
  label: {
    position: 'absolute',
    left: 0,
    right: 0,
    textAlign: 'center',
    fontSize: appFontSizes.headline,
  },
});
