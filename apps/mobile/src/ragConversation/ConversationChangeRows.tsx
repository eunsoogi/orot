import { createContext, useContext, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import type { ConversationChange } from '../storage/conversationChangeLines';
import { useShownChanges } from './ConversationChangesProvider';

/** Opens the memory or the record of a line. The route supplies it. */
export const OpenChangedItemContext = createContext<
  ((item: NonNullable<ConversationChange['opens']>) => void) | undefined
>(undefined);

const undoneTooLate = (change: ConversationChange) =>
  change.undoFailed && !change.undoable;

function changeWords(change: ConversationChange) {
  if (change.state === 'undone') return t('conversationChange.undone');
  if (undoneTooLate(change)) return t('conversationChange.undoFailed');
  if (change.reason) return t(`conversationChange.reason.${change.reason}`);
  const words = t(
    `conversationChange.${change.item}.${change.action}.${change.state}`,
  );
  return change.removedText
    ? `${words} · ${change.removedText.replace(/\s+/g, ' ')}`
    : words;
}

/** What the AI changed for the person, at the end of the answer that did it. */
export function ConversationChangeRows({
  requestId,
  onCall = false,
}: {
  readonly requestId: string | undefined;
  /** The call screen covers the app, so nothing opens from there. */
  readonly onCall?: boolean;
}) {
  const shown = useShownChanges();
  const lines = requestId ? shown?.lines.get(requestId) : undefined;
  if (!shown || !lines?.length) return null;
  return (
    <View style={styles.rows} testID="conversation-changes">
      {lines.map(change => (
        <ChangeRow
          key={change.id}
          change={change}
          undo={shown.undo}
          onCall={onCall}
        />
      ))}
    </View>
  );
}

function ChangeRow({
  change,
  undo,
  onCall,
}: {
  readonly change: ConversationChange;
  readonly undo: (id: string) => Promise<void>;
  readonly onCall: boolean;
}) {
  const open = useContext(OpenChangedItemContext);
  const [undoing, setUndoing] = useState(false);
  const { opens } = change;
  return (
    <View testID="conversation-change">
      <View style={styles.row}>
        <AppText
          accessibilityLiveRegion="polite"
          numberOfLines={change.removedText ? 1 : undefined}
          style={styles.words}
        >
          {changeWords(change)}
        </AppText>
        {opens && open && !onCall ? (
          <AppButton
            title={t('conversationChange.open')}
            variant="text"
            size="compact"
            onPress={() => open(opens)}
          />
        ) : null}
        {change.undoable ? (
          <AppButton
            title={t('conversationChange.undo')}
            variant="text"
            size="compact"
            disabled={undoing}
            onPress={() => {
              setUndoing(true);
              undo(change.id)
                .catch(() => undefined)
                .finally(() => setUndoing(false));
            }}
          />
        ) : null}
      </View>
      {change.undoFailed && change.undoable ? (
        <AppText accessibilityRole="alert" style={styles.words}>
          {t('conversationChange.undoFailed')}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  rows: { gap: appSpacing.xs },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: appSpacing.sm,
  },
  words: {
    flexShrink: 1,
    color: appColors.secondary,
    fontSize: appFontSizes.footnote,
    lineHeight: appLineHeights.footnote,
  },
});
