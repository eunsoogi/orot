import { StyleSheet, View } from 'react-native';
import { AppText } from '../layout/AppText';
import type { NarrativePart } from './savedPossibilityNarrativeParts';
import { styles as conversationStyles } from './ConversationScreen.styles';
import { ReportA2UISection } from './ReportA2UISection';

type Group = {
  readonly heading?: string;
  readonly bodies: string[];
};

/** Keep each stored heading with the bodies that follow it, in order. */
function narrativeGroups(parts: readonly NarrativePart[]): Group[] {
  const groups: Group[] = [];
  for (const part of parts) {
    if (part.kind === 'heading' || !groups.length)
      groups.push({
        ...(part.kind === 'heading' ? { heading: part.text } : {}),
        bodies: [],
      });
    if (part.kind === 'body') groups[groups.length - 1]!.bodies.push(part.text);
  }
  return groups;
}

/** A retained possibility answer with its own headings. Headings stay native
 * headers; each group's stored bodies form one A2UI surface, unchanged. */
export function SavedPossibilityNarrative({
  parts,
  testID,
  selectable,
}: {
  readonly parts: readonly NarrativePart[];
  readonly testID?: string;
  readonly selectable?: boolean;
}) {
  return (
    <View testID={testID} style={styles.narrative}>
      {narrativeGroups(parts).map((group, index) => (
        <View key={index} style={styles.narrative}>
          {group.heading !== undefined ? (
            <AppText
              selectable={selectable}
              accessibilityRole="header"
              style={[conversationStyles.messageText, styles.heading]}
            >
              {group.heading}
            </AppText>
          ) : null}
          <ReportA2UISection
            section={{ paragraphs: group.bodies, emphasis: index === 0 }}
            fallback={group.bodies.map((text, number) => (
              <AppText
                key={number}
                selectable={selectable}
                style={conversationStyles.messageText}
              >
                {text}
              </AppText>
            ))}
          />
        </View>
      ))}
    </View>
  );
}
const styles = StyleSheet.create({
  narrative: { gap: 6 },
  heading: { fontWeight: '600' },
});
