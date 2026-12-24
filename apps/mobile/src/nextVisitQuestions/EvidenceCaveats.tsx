import { Text, View } from 'react-native';
import { AppSymbol } from '../layout/AppSymbol';
import { evidenceCaveatCopy } from './copy';
import { DOCUMENT_CAVEAT_CODE, documentCaveatText } from './documentCaveat';
import { createNextVisitStyles } from './styles';
import type {
  EvidenceCaveat,
  NextVisitQuestion,
  NextVisitQuestionsTheme,
} from './types';

/** Shows evidence limits in the generation and review flows, on the question
 * card and below saved lists. A notice about the given questions' undated
 * documents comes first, then the app-written lines about Conversation photos
 * or meals that were not used. */
export function EvidenceCaveats({
  caveats,
  notices = [],
  questions = [],
  theme,
}: {
  readonly caveats: readonly EvidenceCaveat[];
  readonly notices?: readonly string[];
  readonly questions?: readonly NextVisitQuestion[];
  readonly theme: NextVisitQuestionsTheme;
}) {
  const styles = createNextVisitStyles(theme);
  const documentCaveat = documentCaveatText(questions);
  const visible = [...new Set(caveats)].filter(
    item => item !== 'truncated_results',
  );
  const lines = [...new Set(notices)];
  if (visible.length === 0 && !documentCaveat && !lines.length) return null;
  return (
    <View style={styles.caveatBox} testID="next-visit-caveats">
      <AppSymbol
        name="exclamationmark.circle.fill"
        color={theme.colors.warning}
      />
      <View style={styles.caveatContent}>
        {documentCaveat ? (
          <Text
            accessibilityRole="text"
            style={styles.caveatText}
            testID={`next-visit-caveat-${DOCUMENT_CAVEAT_CODE}`}
          >
            {documentCaveat}
          </Text>
        ) : null}
        {lines.map((line, index) => (
          <Text
            accessibilityRole="text"
            key={line}
            style={styles.caveatText}
            testID={`next-visit-local-notice-${index}`}
          >
            {line}
          </Text>
        ))}
        {visible.map(caveat => (
          <Text
            accessibilityRole="text"
            key={caveat}
            style={styles.caveatText}
            testID={`next-visit-caveat-${caveat}`}
          >
            {evidenceCaveatCopy[caveat]}
          </Text>
        ))}
      </View>
    </View>
  );
}
