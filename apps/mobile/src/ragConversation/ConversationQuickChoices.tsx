import { createContext, useContext, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { t } from '../i18n';
import type { ChoiceBoundary } from './conversationChoiceBoundary';
import { CONVERSATION_SECTION_GAP } from './ConversationScreen.styles';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

export const ConversationChoiceBoundary =
  createContext<ChoiceBoundary>(undefined);

/** Mark only the actual restored boundary; fresh choices keep their plain rule. */
export function ConversationQuickChoices({
  children,
  restoredOnly = false,
}: {
  children?: ReactNode;
  restoredOnly?: boolean;
}) {
  const boundary = useContext(ConversationChoiceBoundary);
  const restored = boundary === 'restored';
  if (restoredOnly && !restored) return null;
  return (
    <View
      style={[
        styles.choices,
        !boundary && styles.freshChoices,
        boundary === 'marked' && styles.markedChoices,
      ]}
      testID="conversation-quick-choices"
    >
      {boundary === 'marked' ? null : (
        <View
          testID="conversation-choices-divider"
          style={styles.divider}
          accessible={false}
          pointerEvents="none"
        >
          <View style={styles.rule} accessibilityElementsHidden />
          {restored ? (
            <>
              <AppText accessibilityRole="header" style={styles.label}>
                {t('ragConversation.history.previousConversation')}
              </AppText>
              <View style={styles.rule} accessibilityElementsHidden />
            </>
          ) : null}
        </View>
      )}
      {children}
    </View>
  );
}
const styles = StyleSheet.create({
  choices: { gap: appSpacing.md },
  freshChoices: { paddingVertical: CONVERSATION_SECTION_GAP },
  markedChoices: { paddingBottom: CONVERSATION_SECTION_GAP },
  divider: {
    marginBottom: CONVERSATION_SECTION_GAP - appSpacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.md,
  },
  rule: { flex: 1, height: 1, backgroundColor: appColors.border },
  label: {
    flexShrink: 1,
    maxWidth: '80%',
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
    textAlign: 'center',
  },
});
