import { AttachmentChooserEnabled } from './ConversationAttachmentChooser';
import { ReferencePickerEnabled } from './ConversationReferenceActions';
import { ConversationRecordingComposer } from './ConversationRecordingComposer';
import { bindOverviewSummarySender } from './bindOverviewSummarySender';
import { useContext, type ReactNode } from 'react';
import { Keyboard, Pressable, StyleSheet, View } from 'react-native';
import { AppSymbol } from '../layout/AppSymbol';
import { appSpacing } from '../layout/appSpacing';
import { appColors } from '../layout/appColors';
import { getRagConversationCopy } from './copy';
import { ConversationSteeringComposer } from './ConversationSteeringComposer';
import { OverviewComposerOmitsFooter } from './ConversationOverviewContent';
import { conversationComposerDisabled } from './conversationComposerDisabled';
import { composerSendWithReportBookmark } from './explicitDailyReportBookmark';
import type { ConversationScreenProps } from './ConversationScreenProps';
import type {
  ConversationSession,
  ConversationSessions,
} from './conversationSessionTypes';
import type { useConversationScreenControls } from './useConversationScreenControls';

type Controls = Pick<
  ReturnType<typeof useConversationScreenControls>,
  'photo' | 'status' | 'trailingAction'
>;

/** Both placements share one authority for drafts, photos, steering, and feature-aware send. */
export function ConversationOwnedComposer({
  session,
  store,
  controls,
  referenceRouteKey,
  referenceRevision,
  isEntryCurrent,
  compact,
  maximumInputHeight,
  preflightError,
  onSend,
  prepareVisitQuestions,
  onOpenHistory,
  extraAction,
}: {
  readonly session: ConversationSession;
  readonly store: ConversationSessions;
  readonly referenceRouteKey?: string;
  readonly referenceRevision?: number;
  readonly controls: Controls;
  readonly isEntryCurrent?: () => boolean;
  readonly compact: boolean;
  readonly maximumInputHeight?: number;
  readonly preflightError: string;
  readonly onSend: ConversationScreenProps['onSend'];
  readonly prepareVisitQuestions?: ConversationScreenProps['prepareVisitQuestions'];
  readonly onOpenHistory?: () => void;
  readonly extraAction?: ReactNode;
}) {
  const id = session.id;
  const overviewDock = useContext(OverviewComposerOmitsFooter);
  const references = useContext(ReferencePickerEnabled);
  const props = {
    ...controls,
    trailingAction:
      extraAction || onOpenHistory ? (
        <>
          {onOpenHistory && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={getRagConversationCopy().sessions}
              style={styles.action}
              testID="conversation-composer-history"
              onPress={() => {
                if (isEntryCurrent?.() === false) return;
                // History uses its own navigation surface; leave the unsent draft in the store.
                Keyboard.dismiss();
                onOpenHistory();
              }}
            >
              <View
                pointerEvents="none"
                style={overviewDock && styles.overviewHistoryGlyph}
              >
                <AppSymbol
                  name="clock.arrow.circlepath"
                  color={appColors.text}
                />
              </View>
            </Pressable>
          )}
          {extraAction}
          {controls.trailingAction}
        </>
      ) : (
        controls.trailingAction
      ),
    session,
    store,
    isEntryCurrent,
    cancelling: session.requestActivity?.stage === 'cancelling',
    disabled: conversationComposerDisabled(session, store.continuous),
    compact,
    maximumInputHeight,
    preflightError,
    onChangeText: (value: string) => store.setDraft(id, value),
  };
  if (references && referenceRevision !== undefined)
    return (
      <AttachmentChooserEnabled.Provider value>
        <ConversationRecordingComposer
          {...props}
          key={JSON.stringify([id, referenceRouteKey, referenceRevision])}
          unified
          ordinaryEntry
          routeKey={referenceRouteKey}
          modelRevision={referenceRevision}
          send={onSend}
          prepare={prepareVisitQuestions}
        />
      </AttachmentChooserEnabled.Provider>
    );
  return (
    <ConversationSteeringComposer
      {...props}
      onSend={composerSendWithReportBookmark(
        store,
        id,
        isEntryCurrent,
        bindOverviewSummarySender(store, id, onSend),
        prepareVisitQuestions,
      )}
      onCancel={() => store.cancel(id)}
    />
  );
}

const styles = StyleSheet.create({
  // Move the glyph toward Voice, not the separate touch target.
  overviewHistoryGlyph: { marginStart: appSpacing.xxl },
  action: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
