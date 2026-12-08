import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import { AppText } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import type { MedicalDocumentSaveResult } from '../../medicalDocuments/medicalDocumentImportService';
import { ConversationOverviewVisibility } from '../../ragConversation/ConversationOverviewContent';
import { appRadii } from '../../layout/appRadii';
import { appSpacing } from '../../layout/appSpacing';

const Feedback = createContext<{
  readonly result?: MedicalDocumentSaveResult;
  readonly setResult: (result?: MedicalDocumentSaveResult) => void;
}>({ setResult: () => {} });

/** Share the import outcome across the child route and retained Overview. */
export function OverviewImportFeedbackProvider({
  children,
}: {
  readonly children: ReactNode;
}) {
  const [result, setResult] = useState<MedicalDocumentSaveResult>();
  const value = useMemo(() => ({ result, setResult }), [result]);
  return <Feedback.Provider value={value}>{children}</Feedback.Provider>;
}

export function useOverviewImportFeedback() {
  return useContext(Feedback);
}

/** Present the outcome outside the empty card, which disappears after a save. */
export function OverviewImportFeedback() {
  const { result, setResult } = useOverviewImportFeedback();
  const visible = useContext(ConversationOverviewVisibility);
  const message =
    result &&
    t(
      result === 'saved'
        ? 'medicalDocument.review.saved'
        : 'medicalDocument.review.duplicate',
    );

  useEffect(() => {
    if (visible && message) AccessibilityInfo.announceForAccessibility(message);
  }, [message, visible]);

  if (!visible || !message) return null;
  return (
    <View style={styles.notice}>
      <AppText>{message}</AppText>
      <Pressable
        accessibilityRole="button"
        style={styles.dismiss}
        onPress={() => setResult()}
      >
        <AppText>{t('overview.firstUse.dismissImportFeedback')}</AppText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  notice: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.xl,
    padding: appSpacing.lg,
  },
  dismiss: { minHeight: 44, justifyContent: 'center' },
});
