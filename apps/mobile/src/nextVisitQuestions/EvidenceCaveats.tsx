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

/** Shows evidence limits in the standalone generation and review flows; a
 * notice about the shown questions' undated documents comes first. */
export function EvidenceCaveats({
  caveats,
  questions = [],
  theme,
}: {
  readonly caveats: readonly EvidenceCaveat[];
  readonly questions?: readonly NextVisitQuestion[];
  readonly theme: NextVisitQuestionsTheme;
}) {
  const styles = createNextVisitStyles(theme);
  const documentCaveat = documentCaveatText(questions);
  const visible = [...new Set(caveats)].filter(
    item => item !== 'truncated_results',
  );
  if (visible.length === 0 && !documentCaveat) return null;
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
