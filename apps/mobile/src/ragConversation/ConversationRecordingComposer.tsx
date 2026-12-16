import { ConversationReferenceActions } from './ConversationReferenceActions';
import { useGeneratedMaterialPicker } from './useGeneratedMaterialPicker';
import { bindOverviewSummarySender } from './bindOverviewSummarySender';
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { t } from '../i18n';
import { ComposerInlineAction } from './ComposerInlineAction';
import { ConversationSteeringComposer } from './ConversationSteeringComposer';
import { ConversationRecordingPicker } from './ConversationRecordingPicker';
import { composerSendWithReportBookmark } from './explicitDailyReportBookmark';
import { useConversationFileAttachment } from './useConversationFileAttachment';
import { useConversationRecordingAttachment } from './useConversationRecordingAttachment';
import type { ConversationScreenProps } from './ConversationScreenProps';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';

type Props = Omit<
  React.ComponentProps<typeof ConversationSteeringComposer>,
  'onSend' | 'onCancel' | 'renderTrailingAction'
> & {
  readonly routeKey?: string;
  readonly isEntryCurrent?: () => boolean;
  readonly modelRevision?: number;
  readonly unified?: boolean;
  readonly ordinaryEntry: boolean;
  readonly send: ConversationScreenProps['onSend'];
  readonly prepare?: ConversationScreenProps['prepareVisitQuestions'];
};

/** The picker decorates only an explicit composer send and leaves the existing photo control intact. */
export function ConversationRecordingComposer({
  routeKey,
  isEntryCurrent,
  modelRevision,
  ordinaryEntry,
  unified = false,
  send,
  prepare,
  ...composer
}: Props) {
  const { session, store, photo } = composer;
  const { id } = session;
  const attachment = useConversationRecordingAttachment({
    store,
    id,
    modelRevision,
    routeKey,
    isEntryCurrent,
    ordinary: ordinaryEntry,
  });
  const materials = useGeneratedMaterialPicker(
    store,
    id,
    unified,
    isEntryCurrent,
    modelRevision,
  );
  const fileAttachment = useConversationFileAttachment({
    store,
    id,
    enabled: unified,
    routeKey,
    modelRevision,
    isEntryCurrent,
  });
  const blocked =
    !!attachment.selected ||
    attachment.open ||
    !!materials.selected ||
    materials.busy ||
    fileAttachment.blocksSend;
  // Direct photos live outside the session snapshot. Follow their presence
  // here so the menu and the final guard agree before another screen render.
  const hasDirectPhoto = useSyncExternalStore(
    store.directPhotoDrafts.subscribe,
    () => Boolean(store.directPhotoDrafts.read(id)),
  );
  const canOpen =
    unified &&
    attachment.enabled &&
    !blocked &&
    !composer.disabled &&
    !session.busy &&
    !session.preparingSend &&
    photo?.status === 'empty' &&
    !hasDirectPhoto;
  // A dismissed sheet may invoke its choice only once and only on this mount.
  const live = useRef(false);
  useLayoutEffect(() => {
    live.current = canOpen;
    return () => {
      live.current = false;
    };
  }, [canOpen]);
  const choose = (open: () => void) => {
    if (
      !live.current ||
      store.directPhotoDrafts.paused() ||
      store.directPhotoDrafts.read(id)
    )
      return;
    live.current = false;
    open();
  };
  const ordinarySend = composerSendWithReportBookmark(
    store,
    id,
    isEntryCurrent,
    unified ? bindOverviewSummarySender(store, id, send) : send,
    prepare,
  );
  return (
    <ConversationReferenceActions.Provider
      value={
        canOpen
          ? {
              ...(fileAttachment.available
                ? { files: () => choose(fileAttachment.pick) }
                : {}),
              recordings: () => choose(attachment.openPicker),
              materials: () =>
                choose(() => {
                  materials.open().catch(materials.clear);
                }),
            }
          : null
      }
    >
      {materials.surface}
      {fileAttachment.selected ? (
        <View style={styles.selected} testID="conversation-file-selection">
          <AppText
            accessibilityLabel={fileAttachment.selectedLabel}
            style={styles.title}
          >
            {fileAttachment.selectedLabel}
          </AppText>
          <ComposerInlineAction
            symbolName="xmark"
            accessibilityLabel={t('ragConversation.file.remove')}
            onPress={fileAttachment.remove}
            style={styles.action}
            testID="conversation-file-remove"
          />
        </View>
      ) : null}
      {attachment.selected ? (
        <View style={styles.selected} testID="conversation-recording-selection">
          <AppText
            accessibilityLabel={attachment.selectedName}
            style={styles.title}
          >
            {attachment.selectedName}
          </AppText>
          <ComposerInlineAction
            symbolName="xmark"
            accessibilityLabel={t('ragConversation.recording.remove')}
            onPress={attachment.clear}
            style={styles.action}
          />
        </View>
      ) : null}
      <ConversationSteeringComposer
        {...composer}
        attachmentBusy={blocked}
        preflightError={fileAttachment.error ?? composer.preflightError}
        photo={
          photo && {
            ...photo,
            pickerDisabled: photo.pickerDisabled || blocked,
          }
        }
        renderTrailingAction={directPhotoOwned =>
          unified ? (
            blocked ? (
              <></>
            ) : (
              composer.trailingAction
            )
          ) : attachment.enabled ? (
            <>
              <ComposerInlineAction
                symbolName="waveform"
                accessibilityLabel={t('ragConversation.recording.select')}
                disabled={
                  composer.disabled ||
                  directPhotoOwned ||
                  session.busy ||
                  !!session.preparingSend ||
                  Boolean(photo && photo.status !== 'empty')
                }
                onPress={attachment.openPicker}
                style={styles.action}
                testID="conversation-recording-choose"
              />
              {!attachment.selected ? composer.trailingAction : null}
            </>
          ) : (
            composer.trailingAction
          )
        }
        onSend={() => {
          if (fileAttachment.blocksSend) {
            fileAttachment.dispatch();
            return;
          }
          if (
            materials.intercept(send) ||
            materials.selected ||
            materials.busy ||
            attachment.open
          )
            return;
          if (!attachment.dispatch(send) && !attachment.selected)
            ordinarySend();
        }}
        onCancel={() => {
          fileAttachment.clear();
          materials.clear();
          attachment.clear();
          store.cancel(id);
        }}
      />
      {attachment.open ? (
        <ConversationRecordingPicker attachment={attachment} />
      ) : null}
    </ConversationReferenceActions.Provider>
  );
}

const styles = StyleSheet.create({
  selected: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: appSpacing.md,
    paddingLeft: appSpacing.md,
    borderRadius: appRadii.control,
    backgroundColor: appColors.surface,
  },
  title: { flex: 1, color: appColors.text },
  action: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
