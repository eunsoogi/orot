import type { ReactNode } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { AppSymbol } from '../layout/AppSymbol';
import { appColors } from '../layout/appColors';
import { styles } from './ConversationScreen.styles';

interface SourcePillProps {
  readonly testID?: string;
  readonly label: string;
  readonly hint?: string;
  readonly caption: string;
  readonly icon: 'book' | 'doc.text' | 'globe';
  readonly disabled?: boolean;
  readonly busy?: boolean;
  readonly expanded?: boolean;
  /** Show the whole caption over as many lines as it needs, up to the
   * available width, instead of one line in a 210 pt pill. The shape, role,
   * accessibility name and press action stay the same. */
  readonly wrapCaption?: boolean;
  readonly onPress: () => void;
}

/** Source capabilities keep their own press resolver; this is shared presentation only. */
export function ConversationSourcePill({
  testID,
  label,
  hint,
  caption,
  icon,
  disabled,
  busy,
  expanded,
  wrapCaption = false,
  onPress,
}: SourcePillProps) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole={icon === 'globe' ? 'link' : 'button'}
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{
        disabled: Boolean(disabled || busy),
        busy,
        expanded,
      }}
      disabled={disabled || busy}
      style={
        wrapCaption ? [styles.source, styles.wrappedSource] : styles.source
      }
      onPress={onPress}
    >
      <AppSymbol name={icon} color={appColors.primaryText} size={18} />
      <Text
        numberOfLines={wrapCaption ? undefined : 1}
        style={styles.sourceText}
      >
        {caption}
      </Text>
    </Pressable>
  );
}

/** A report's sources as left-aligned pills that wrap onto further lines
 * instead of scrolling sideways, so every source stays reachable at narrow
 * widths and large text without a horizontal scroll. */
export function ConversationCitationWrap({
  children,
  testID = 'rag-conversation-sources',
}: {
  readonly children: ReactNode;
  readonly testID?: string;
}) {
  return (
    <View testID={testID} style={styles.wrappedSources}>
      {children}
    </View>
  );
}

/** A contextual citation strip does not take the composer focus or inherit shell rail bleed. */
export function ConversationCitationStrip({
  children,
  testID = 'rag-conversation-sources',
  lockToHorizontal = false,
}: {
  readonly children: ReactNode;
  readonly testID?: string;
  readonly lockToHorizontal?: boolean;
}) {
  return (
    <ScrollView
      testID={testID}
      horizontal
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
      {...(lockToHorizontal
        ? {
            directionalLockEnabled: true,
            alwaysBounceVertical: false,
            showsVerticalScrollIndicator: false,
          }
        : {})}
      style={styles.sourcesViewport}
      contentContainerStyle={styles.sources}
    >
      {children}
    </ScrollView>
  );
}
