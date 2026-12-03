import { View } from 'react-native';
import type { EvidenceReference } from '@orot/agent-runtime';
import { AppText } from '../layout/AppText';
import { t } from '../i18n';
import { styles } from './ConversationScreen.styles';
import { ConversationSourcePill } from './ConversationSourcePill';
import { passageBreak } from './conversationPassageSources';

export interface ConversationPassageActions {
  readonly sources: ReadonlyMap<string, EvidenceReference>;
  readonly open: (reference: EvidenceReference) => void;
}

/** Give each source its own native accessibility element after its record
 * passage. The existing opener owns permission, detail and transcript return. */
export function ConversationPassageText({
  content,
  actions,
  selectable,
  testID,
}: {
  readonly content: string;
  readonly actions: ConversationPassageActions;
  readonly selectable: boolean;
  readonly testID?: string;
}) {
  return (
    <View testID={testID} style={styles.sourcedPassages}>
      {content
        .trimEnd()
        .split(passageBreak)
        .map((text, index) => {
          return (
            <View key={index} style={styles.sourcedPassage}>
              <AppText selectable={selectable} style={styles.messageText}>
                {text}
              </AppText>
              <ConversationPassageSource
                actions={actions}
                text={text}
                index={index}
              />
            </View>
          );
        })}
    </View>
  );
}

/** Only the exact bound paragraph can supply the adjacent source action. */
export function ConversationPassageSource({
  actions,
  text,
  index,
}: {
  readonly actions: ConversationPassageActions;
  readonly text: string;
  readonly index: number;
}) {
  const source = actions.sources.get(text);
  if (!source) return null;
  return (
    <View style={styles.passageSourceControl}>
      <ConversationSourcePill
        caption={t('ragConversation.conversation.passageSource')}
        label={t('ragConversation.conversation.passageSourceLabel', {
          number: index + 1,
        })}
        icon="doc.text"
        onPress={() => actions.open(source)}
      />
    </View>
  );
}
