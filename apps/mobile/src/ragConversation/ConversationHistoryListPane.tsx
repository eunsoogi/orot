import type { ReactNode } from 'react';
import { useState } from 'react';
import {
  Platform,
  Pressable,
  requireNativeComponent,
  StyleSheet,
  View,
} from 'react-native';
import type { NativeSyntheticEvent, ViewProps } from 'react-native';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { ConversationHistoryHeader } from './ConversationHistoryHeader';
import type {
  ConversationHistoryRow,
  HistoryDeletionActions,
} from './ConversationHistoryScreen';
import { useNavigationRouteActions } from '../navigation/useNavigationRouteActions';
import { t } from '../i18n';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';

interface NativeHistoryProps extends ViewProps {
  readonly rows: readonly ConversationHistoryRow[];
  readonly onSelectSession: (
    event: NativeSyntheticEvent<{ id: number }>,
  ) => void;
  readonly onDeleteSession: (
    event: NativeSyntheticEvent<{ id: number }>,
  ) => void;
  readonly onContentHeightChange: (
    event: NativeSyntheticEvent<{ height: number }>,
  ) => void;
}

const NativeHistory =
  Platform.OS === 'ios'
    ? requireNativeComponent<NativeHistoryProps>('ConversationHistoryView')
    : null;

/** Keeps UIKit row gestures beside the React-owned header and reversible session actions. */
export function ConversationHistoryListPane({
  deletion,
  feedback,
  onCreateSession,
  onDeleteSession,
  onOpenSavedAnalysis,
  onOpenSavedVisitQuestions,
  onSelectSession,
  rows,
  conversationCount = rows.length,
}: {
  readonly deletion: HistoryDeletionActions | null;
  readonly feedback?: ReactNode;
  readonly onCreateSession: () => void;
  readonly onDeleteSession: (id: number) => void;
  readonly onOpenSavedAnalysis?: () => void;
  readonly onOpenSavedVisitQuestions?: () => void;
  readonly onSelectSession: (id: number) => void;
  readonly rows: readonly ConversationHistoryRow[];
  readonly conversationCount?: number;
}) {
  const [nativeHeight, setNativeHeight] = useState(1);
  const hasDock = useNavigationRouteActions([
    {
      id: 'new-history-session',
      label: t('ragConversation.history.newConversation'),
      accessibilityLabel: t('ragConversation.history.newConversation'),
      testID: 'conversation-history-new',
      systemImageName: 'plus',
      onPress: onCreateSession,
    },
  ]);
  return (
    <View style={styles.pane} testID="conversation-history-pane">
      <ConversationHistoryHeader
        conversationCount={conversationCount}
        onCreateSession={onCreateSession}
        onOpenSavedAnalysis={onOpenSavedAnalysis}
        onOpenSavedVisitQuestions={onOpenSavedVisitQuestions}
        showNewSession={!hasDock}
      />
      {feedback}
      {NativeHistory ? (
        <NativeHistory
          testID="conversation-history-list"
          style={[styles.list, { height: nativeHeight }]}
          rows={rows}
          onSelectSession={event => onSelectSession(event.nativeEvent.id)}
          onDeleteSession={event => onDeleteSession(event.nativeEvent.id)}
          onContentHeightChange={event => {
            const height = event.nativeEvent.height;
            if (Number.isFinite(height) && height > 0)
              setNativeHeight(previous =>
                Math.abs(previous - height) < 0.5 ? previous : height,
              );
          }}
        />
      ) : (
        <View style={styles.list}>
          {rows.map(row => (
            <Pressable
              key={row.id}
              accessibilityRole="button"
              accessibilityLabel={row.title}
              accessibilityActions={[
                {
                  name: 'delete',
                  label: t('ragConversation.history.deleteAction'),
                },
              ]}
              onAccessibilityAction={event => {
                if (event.nativeEvent.actionName === 'delete')
                  onDeleteSession(row.id);
              }}
              onPress={() => onSelectSession(row.id)}
            >
              <Text>{row.title}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {deletion ? (
        <View style={styles.undo} accessibilityLiveRegion="polite">
          <Text style={styles.undoMessage}>
            {deletion.title ?? t('ragConversation.history.deleted')}
          </Text>
          {deletion.confirm ? (
            <AppButton
              title={t('ragConversation.history.confirmDelete')}
              variant="secondary"
              onPress={deletion.confirm}
              testID="conversation-history-confirm-delete"
            />
          ) : null}
          <View style={styles.undoAction}>
            <AppButton
              title={t('ragConversation.history.undoDelete')}
              variant="secondary"
              onPress={deletion.undo}
              testID="conversation-history-undo"
            />
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  pane: { flex: 1, minWidth: 0, minHeight: 0 },
  list: { minWidth: 0 },
  undo: {
    marginHorizontal: appSpacing.xxl,
    padding: appSpacing.md,
    borderRadius: appRadii.lg,
    backgroundColor: appColors.surface,
    flexDirection: 'row',
    // Large accessibility labels wrap instead of escaping the history panel.
    flexWrap: 'wrap',
    gap: appSpacing.sm,
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  undoMessage: { flexShrink: 1 },
  undoAction: { maxWidth: '100%', marginLeft: 'auto' },
});
