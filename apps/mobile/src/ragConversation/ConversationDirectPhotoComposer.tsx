import { ConversationReferenceActions } from './ConversationReferenceActions';
import { t } from '../i18n';
import {
  ConversationAttachmentChooser,
  AttachmentChooserEnabled,
} from './ConversationAttachmentChooser';
import { useContext, useMemo, type ComponentProps } from 'react';
import { ConversationComposer } from './ConversationComposer';
import { useCarriedConversationSend } from './useCarriedConversationSend';
import { useConversationDirectPhoto } from './useConversationDirectPhoto';
import type {
  ConversationSession,
  ConversationSessions,
} from './conversationSessionTypes';

type Props = ComponentProps<typeof ConversationComposer>;

/** Only direct image selection is exposed here. Keep the ordinary sender for
 * typed turns; unavailable image transport must not fall back to OCR. */
export function ConversationDirectPhotoComposer({
  composer,
  session,
  store,
  isEntryCurrent,
  renderTrailingAction,
}: {
  readonly composer: Props;
  readonly session: ConversationSession;
  readonly store: ConversationSessions;
  readonly isEntryCurrent?: () => boolean;
  readonly renderTrailingAction?: (
    photoOwned: boolean,
  ) => Props['trailingAction'];
}) {
  const chooser = useContext(AttachmentChooserEnabled);
  const references = useContext(ConversationReferenceActions);
  const direct = useConversationDirectPhoto(session, store, isEntryCurrent);
  const { photo } = composer;
  const { images, picking, sending, message } = direct.state;
  const previews = useMemo(
    () => images?.map(value => 'data:image/jpeg;base64,' + value),
    [images],
  );
  const image = images?.[0];
  const selected = Boolean(image || picking || sending || message);
  const onSend = selected ? direct.send : composer.onSend;
  useCarriedConversationSend({
    session,
    store,
    isEntryCurrent,
    photo: selected,
    send: onSend,
    steer: composer.onSteer,
  });
  if (!photo)
    return (
      <ConversationComposer
        {...composer}
        trailingAction={
          renderTrailingAction?.(false) ?? composer.trailingAction
        }
      />
    );
  const photoOverride: Props['photo'] = {
    ...photo,
    pickerDisabled:
      photo.pickerDisabled || (!direct.available && !(chooser && references)),
    onSelect: () => {
      if (direct.available && !photo.pickerDisabled) direct.pick();
    },
    deliveryReady: false,
    pickerCopy: {
      label: t('ragConversation.photo.select'),
      hint: t('ragConversation.photo.groupSelectHint'),
    },
    sendingInTranscript: true,
    ...(selected
      ? {
          // During a mounted Send, history owns the preview, not the composer.
          status: sending
            ? 'transferring'
            : image
              ? 'ready'
              : picking
                ? 'preparing'
                : 'error',
          previewData: image ? 'data:image/jpeg;base64,' + image : undefined,
          previewGroup: previews,
          onRemoveAt: direct.removeAt,
          deliveryReady: Boolean(image),
          deliveryMode: 'image',
          hasPhoto: Boolean(image || message),
          onRemove: direct.remove,
        }
      : {}),
  };
  const props: Props = {
    ...composer,
    photo: photoOverride,
    trailingAction: renderTrailingAction?.(selected) ?? composer.trailingAction,
    busy: composer.busy || Boolean(sending),
    onSteer: sending ? undefined : composer.onSteer,
    onCancel: sending ? direct.remove : composer.onCancel,
    onSend,
    preflightError: message ?? composer.preflightError,
  };
  return chooser ? (
    <ConversationAttachmentChooser
      composer={props}
      sessionId={session.id}
      store={store}
      isEntryCurrent={isEntryCurrent}
      photoAvailable={direct.available}
      pick={direct.pick}
    />
  ) : (
    <ConversationComposer {...props} />
  );
}
