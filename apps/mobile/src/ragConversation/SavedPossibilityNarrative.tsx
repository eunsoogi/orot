import { StyleSheet, View } from 'react-native';
import { AppText } from '../layout/AppText';
import type { NarrativePart } from './savedPossibilityNarrativeParts';
import { styles as conversationStyles } from './ConversationScreen.styles';
import { ReportA2UISection } from './ReportA2UISection';
import { appSpacing } from '../layout/appSpacing';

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

/** A retained possibility answer with its own headings. Each group's stored
 * bodies form one A2UI surface, unchanged; the first is the key-point card. */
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
        <ReportA2UISection
          key={index}
          section={{
            title: group.heading,
            paragraphs: group.bodies,
            emphasis: index === 0,
          }}
          selectable={selectable}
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
      ))}
    </View>
  );
}
const styles = StyleSheet.create({
  narrative: { gap: appSpacing.tight },
});
