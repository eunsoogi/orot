import { minimumConversationComposerInputHeight } from './conversationComposerLayout';
import { useContext, useEffect, useState } from 'react';
import { type TextInput, useWindowDimensions, View } from 'react-native';
import { t } from '../i18n';
import { appColors } from '../layout/appColors';
import { AppText as Text } from '../layout/AppText';
import { PillTextEditingInput } from '../layout/PillTextInput';
import { OverviewComposerCompactPlaceholder } from './ConversationOverviewContent';
import { styles } from './ConversationScreen.styles';

/** Keep focus ownership tied to the mounted native input across sheet dismissal. */
export type ComposerInputInstance = React.ComponentRef<typeof TextInput>;

/** Keeps UIKit's editable input mounted while measuring the current visual hint. */
export function ConversationComposerInput({
  inputRef,
  value,
  onChangeText,
  availableHeight,
  accessibilityLabel,
}: {
  readonly inputRef?: React.Ref<ComposerInputInstance>;
  readonly value: string;
  readonly onChangeText: (value: string) => void;
  readonly availableHeight: number;
  readonly accessibilityLabel: string;
}) {
  const compactPlaceholder = useContext(OverviewComposerCompactPlaceholder);
  const placeholder = compactPlaceholder
    ? t('ragConversation.pendingPhotoPlaceholder')
    : accessibilityLabel;
  const { fontScale, height } = useWindowDimensions();
  const textScale = Math.max(1, fontScale);
  // Native text scales its line but not its insets; reserve a full scaled line.
  const minimumHeight = minimumConversationComposerInputHeight(textScale);
  // Reserve the optional tray and keep at least one scaled line of input.
  const maximumHeight = Math.max(
    minimumHeight,
    Math.min(height * 0.2, 160 * textScale, availableHeight),
  );
  const [measuredPlaceholder, setMeasuredPlaceholder] = useState<{
    text: string;
    height: number;
  } | null>(null);
  useEffect(() => setMeasuredPlaceholder(null), [minimumHeight]);
  // The full hint's old wrapped height must not survive the first accepted Send.
  const placeholderHeight =
    measuredPlaceholder?.text === placeholder
      ? measuredPlaceholder.height
      : minimumHeight;
  return (
    <View style={styles.composerEditor}>
      <Text
        key={placeholder}
        pointerEvents="none"
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.input, styles.placeholderMeasurement]}
        onLayout={event =>
          setMeasuredPlaceholder({
            text: placeholder,
            height: Math.ceil(event.nativeEvent.layout.height),
          })
        }
        testID="rag-conversation-placeholder-measurement"
      >
        {placeholder}
      </Text>
      <PillTextEditingInput
        inputRef={inputRef}
        accessibilityLabel={accessibilityLabel}
        // Keep the keyboard available so users can draft while a response runs.
        editable
        maxLength={1000}
        multiline
        scrollEnabled
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={appColors.secondary}
        // Measure only placeholder wrapping so a cleared UITextView sheds its stale height.
        style={[
          styles.input,
          { minHeight: minimumHeight, maxHeight: maximumHeight },
          !value && {
            height: Math.min(
              maximumHeight,
              Math.max(minimumHeight, placeholderHeight),
            ),
          },
        ]}
        testID="rag-conversation-input"
        value={value}
      />
    </View>
  );
}
