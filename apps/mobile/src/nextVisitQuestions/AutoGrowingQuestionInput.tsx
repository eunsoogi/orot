import { useState, type ComponentProps } from 'react';
// eslint-disable-next-line orot-design/no-raw-rn-text -- Hidden opacity-0 measuring mirror outside the accessibility tree; it inherits the input typography only.
import { StyleSheet, Text, View } from 'react-native';
import type { TextInputProps } from 'react-native';
import {
  PillTextEditingInput,
  PillTextInputShell,
} from '../layout/PillTextInput';

/** Measures full text independently of UITextView's sometimes clipped content-size report. */
export function AutoGrowingQuestionInput({
  style,
  pillTone,
  ...props
}: TextInputProps & {
  readonly pillTone?: ComponentProps<typeof PillTextInputShell>['tone'];
}) {
  const [textHeight, setTextHeight] = useState<number>();
  const flattened = StyleSheet.flatten(style);
  const lineHeight = flattened?.lineHeight ?? (flattened?.fontSize ?? 16) * 1.5;
  const typography = { lineHeight, flex: undefined };

  return (
    <View
      style={[
        styles.container,
        { flex: flattened?.flex, minHeight: flattened?.minHeight },
      ]}
    >
      <PillTextInputShell
        tone={pillTone}
        containerTestID={props.testID ? `${props.testID}-field` : undefined}
      >
        <View style={styles.content}>
          {/* Same width, font scaling, padding and borders as the input; never a second accessible label. */}
          <Text
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            pointerEvents="none"
            allowFontScaling={props.allowFontScaling}
            maxFontSizeMultiplier={props.maxFontSizeMultiplier}
            onLayout={event => {
              const height = event.nativeEvent.layout.height;
              if (Number.isFinite(height) && height > 0) {
                setTextHeight(Math.ceil(height));
              }
            }}
            style={[style, typography, styles.measurement]}
            testID={props.testID ? `${props.testID}-measurement` : undefined}
          >
            {props.value || props.placeholder || ' '}
          </Text>
          <PillTextEditingInput
            {...props}
            multiline
            scrollEnabled={false}
            style={[
              style,
              typography,
              textHeight === undefined ? undefined : { height: textHeight },
            ]}
          />
        </View>
      </PillTextInputShell>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { minWidth: 0 },
  content: { flex: 1, minWidth: 0 },
  measurement: { position: 'absolute', left: 0, right: 0, opacity: 0 },
});
