import { View, type LayoutChangeEvent } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import {
  ClassificationConfirmationCaption,
  type ClassificationCaptionCopy,
} from './ClassificationConfirmationCaption';
import type { ClassificationTextLine } from './classificationTextPagination';
import { styles } from './ClassificationPagedStage.styles';

/** Measure native text at the reader's width even before the visible page has
 * been admitted. This invisible intrinsic owner is outside the clipped viewport. */
export function ClassificationReaderMeasurement({
  text,
  identity,
  caption,
  onTextLayout,
  onCaptionLayout,
}: {
  readonly text: string;
  readonly identity: string;
  readonly caption?: ClassificationCaptionCopy;
  readonly onTextLayout: (event: {
    nativeEvent: { lines: readonly ClassificationTextLine[] };
  }) => void;
  readonly onCaptionLayout: (event: LayoutChangeEvent) => void;
}) {
  return (
    <View
      style={styles.measurement}
      testID="classification-reader-measurement-owner"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Text
        key={identity}
        style={styles.text}
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        testID="classification-text-measurement"
        onTextLayout={onTextLayout}
      >
        {text}
      </Text>
      {caption ? (
        <ClassificationConfirmationCaption
          key={`caption-${identity}`}
          copy={caption}
          measuring
          onLayout={onCaptionLayout}
        />
      ) : null}
    </View>
  );
}
