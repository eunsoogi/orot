import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
import {
  AccessibilityInfo,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import { maxConversationChanges } from '../memory/conversationChangeLimit';
import type { ConversationChange } from '../storage/conversationChangeLines';
import { useShownChanges } from './ConversationChangesProvider';

/** Opens the memory or the record of a line. The route supplies it. */
export const OpenChangedItemContext = createContext<
  ((item: NonNullable<ConversationChange['opens']>) => void) | undefined
>(undefined);

const undoneTooLate = (change: ConversationChange) =>
  change.undoFailed && !change.undoable;

function changeWords(change: ConversationChange) {
  if (change.limitReached)
    return t('conversationChange.limit', { count: maxConversationChanges });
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
  const rows = (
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
  return onCall ? <CallRows count={lines.length}>{rows}</CallRows> : rows;
}

/** On the call screen the rows never push the captions or the buttons away: they
 * keep to a part of it and scroll there, with the newest one in sight. */
function CallRows({
  count,
  children,
}: {
  readonly count: number;
  readonly children: ReactNode;
}) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const shown = useRef(0);
  const { fontScale } = useWindowDimensions();
  return (
    <ScrollView
      ref={scroll}
      testID="conversation-changes-scroll"
      nestedScrollEnabled
      style={[styles.onCall, { maxHeight: 96 * Math.min(fontScale, 2) }]}
      contentContainerStyle={styles.onCallContent}
      onContentSizeChange={() => {
        // Only a new row moves them, not the outcome of an undo.
        if (count > shown.current)
          scroll.current?.scrollToEnd({ animated: false });
        shown.current = count;
      }}
    >
      {children}
    </ScrollView>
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
  const pressed = useRef(false);
  const failed = change.undoFailed && change.undoable;
  const outcome = failed
    ? t('conversationChange.undoFailed')
    : changeWords(change);
  useEffect(() => {
    // VoiceOver does not read a text that changes in place.
    if (pressed.current && !undoing) {
      pressed.current = false;
      AccessibilityInfo.announceForAccessibility(outcome);
    }
  }, [undoing, outcome]);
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
            titleStyle={styles.action}
            onPress={() => open(opens)}
          />
        ) : null}
        {change.undoable ? (
          <AppButton
            title={t('conversationChange.undo')}
            variant="text"
            size="compact"
            titleStyle={styles.action}
            disabled={undoing}
            onPress={() => {
              pressed.current = true;
              setUndoing(true);
              undo(change.id)
                .catch(() => undefined)
                .finally(() => setUndoing(false));
            }}
          />
        ) : null}
      </View>
      {failed ? (
        <AppText accessibilityRole="alert" style={styles.words}>
          {outcome}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  rows: { gap: appSpacing.xs },
  onCall: {
    flexGrow: 0,
    flexShrink: 1,
    maxWidth: 600,
  },
  onCallContent: { flexGrow: 0 },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: appSpacing.sm,
  },
  action: {
    fontSize: appFontSizes.footnote,
    lineHeight: appLineHeights.footnote,
  },
  words: {
    flexShrink: 1,
    color: appColors.secondary,
    fontSize: appFontSizes.footnote,
    lineHeight: appLineHeights.footnote,
  },
});
