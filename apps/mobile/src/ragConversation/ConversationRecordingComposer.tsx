import { ConversationReferenceActions } from './ConversationReferenceActions';
import { useGeneratedMaterialPicker } from './useGeneratedMaterialPicker';
import { bindOverviewSummarySender } from './bindOverviewSummarySender';
import { useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { t } from '../i18n';
import { ComposerInlineAction } from './ComposerInlineAction';
import { ConversationSteeringComposer } from './ConversationSteeringComposer';
import { ConversationRecordingPicker } from './ConversationRecordingPicker';
import { composerSendWithReportBookmark } from './explicitDailyReportBookmark';
import { useConversationRecordingAttachment } from './useConversationRecordingAttachment';
import type { ConversationScreenProps } from './ConversationScreenProps';
import { appSpacing } from '../layout/appSpacing';
import { useSelectedOrdinaryLocalComposer } from './useSelectedOrdinaryLocalComposer';
import { useNativeLiteratureReceiver } from './sceneNativeLiteratureDispatch';
import { appRadii } from '../layout/appRadii';

type Props = Omit<
  ComponentProps<typeof ConversationSteeringComposer>,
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
  const [unsupportedAttachment, setUnsupportedAttachment] = useState<number>();
  const rejectAttachment = ordinaryEntry
    ? () => setUnsupportedAttachment(id)
    : undefined;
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
  );
  const blocked =
    !!attachment.selected ||
    attachment.open ||
    !!materials.selected ||
    materials.busy;
  const ownsUnattachedEntry = () =>
    ordinaryEntry &&
    isEntryCurrent?.() === true &&
    store.getSnapshot().activeId === id &&
    !blocked &&
    !composer.disabled &&
    (!photo || photo.status === 'empty') &&
    !store.directPhotoDrafts.read(id);
  const localOrdinary = useSelectedOrdinaryLocalComposer(
    id,
    routeKey,
    modelRevision,
    session.draft,
    () => ownsUnattachedEntry() && !session.busy && !session.preparingSend,
  );
  const receiveNativeLiterature = useNativeLiteratureReceiver(
    store,
    id,
    ownsUnattachedEntry,
  );
  const canOpen =
    unified &&
    attachment.enabled &&
    !blocked &&
    !composer.disabled &&
    !session.busy &&
    !session.preparingSend &&
    photo?.status === 'empty' &&
    !store.directPhotoDrafts.read(id);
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
      {localOrdinary.answer ? (
        <AppText accessibilityLiveRegion="polite">
          {localOrdinary.answer}
        </AppText>
      ) : null}
      {localOrdinary.failed ? (
        <AppText accessibilityLiveRegion="polite">
          {t('ragConversation.preflight.failed')}
        </AppText>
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
        respectOrdinaryLocalSelection={ordinaryEntry}
        preflightError={
          unsupportedAttachment === id && blocked
            ? t('ragConversation.preflight.localAttachmentsUnsupported')
            : composer.preflightError
        }
        ownsUnattachedTypedEntry={ownsUnattachedEntry}
        receiveNativeLiterature={receiveNativeLiterature}
        session={localOrdinary.pending ? { ...session, busy: true } : session}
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
          if (
            materials.intercept(send) ||
            materials.selected ||
            materials.busy ||
            attachment.open
          )
            return;
          if (
            !attachment.dispatch(send, rejectAttachment) &&
            !attachment.selected
          ) {
            if (!localOrdinary.send(session.draft, ordinarySend))
              ordinarySend();
          }
        }}
        onCancel={() => {
          if (localOrdinary.stop()) return;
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
