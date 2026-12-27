import { StyleSheet, useColorScheme } from 'react-native';
import { createNextVisitQuestionsTheme } from '../aiFeatures/integration/nextVisitQuestionsRoutePresentation';
import { appColors } from '../layout/appColors';
import { AppText } from '../layout/AppText';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import { DOCUMENT_CAVEAT_CODE } from '../nextVisitQuestions/documentCaveat';
import { EvidenceCaveats } from '../nextVisitQuestions/EvidenceCaveats';
import type { StoredQuestionNotes } from '../nextVisitQuestions/storedQuestionNotes';

/** The stored notes below a saved question list, in the same order in Records
 * and Overview: undated documents, photo and meal lines, then caveats. Each
 * line is its own text element. Nothing is drawn when nothing is stored. */
export function SavedVisitQuestionNotes({
  notes,
  testIDPrefix,
}: {
  readonly notes: StoredQuestionNotes;
  readonly testIDPrefix: string;
}) {
  const theme = createNextVisitQuestionsTheme(useColorScheme() === 'dark');
  return (
    <>
      {notes.documentNotice ? (
        <AppText
          accessibilityRole="text"
          style={styles.document}
          testID={`${testIDPrefix}-document-caveat-${DOCUMENT_CAVEAT_CODE}`}
        >
          {notes.documentNotice}
        </AppText>
      ) : null}
      <EvidenceCaveats
        caveats={notes.caveats}
        notices={notes.localNotices}
        theme={theme}
      />
    </>
  );
}

const styles = StyleSheet.create({
  document: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
  },
});
