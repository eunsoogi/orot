import { ConversationReferenceActions } from './ConversationReferenceActions';
import { t } from '../i18n';
import {
  ConversationAttachmentChooser,
  AttachmentChooserEnabled,
} from './ConversationAttachmentChooser';
import {
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
  type ComponentProps,
} from 'react';
import { captureDirectPhotoGroup } from '@orot/model-runtime';
import { ConversationComposer } from './ConversationComposer';
import { onlyChecksModel } from './conversationComposerDisabled';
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
  const { documents } = store.directPhotoDrafts;
  useSyncExternalStore(documents.subscribe, documents.version);
  const held = documents.all().length;
  // Photos of an ended Send come back also when the composer holds something, so
  // it can hold more than one message takes. Only its Send checks the limits.
  const overLimit = useMemo(
    () =>
      held + (images ? 1 : 0) > 1 ||
      Boolean(images && !captureDirectPhotoGroup(images)),
    [held, images],
  );
  const [refused, setRefused] = useState(false);
  // The notice ends as soon as enough was removed.
  if (refused && !overLimit) setRefused(false);
  if (!photo)
    return (
      <ConversationComposer
        {...composer}
        trailingAction={
          renderTrailingAction?.(false) ?? composer.trailingAction
        }
      />
    );
  const selected = Boolean(image || picking || sending || message);
  // The first model check after a start takes a moment. The menu button looks
  // the same meanwhile, and a press during the check opens the menu after it.
  const checking =
    chooser &&
    !selected &&
    !composer.busy &&
    onlyChecksModel(session, store.continuous);
  const photoOverride: Props['photo'] = {
    ...photo,
    pickerHolds: checking,
    pickerDisabled:
      photo.pickerDisabled ||
      (!checking && !direct.available && !(chooser && references)),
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
    onSend: () => {
      if (!overLimit) return (selected ? direct.send : composer.onSend)();
      if (store.directPhotoDrafts.paused()) return;
      // This reason replaces the notice that came back with the photos.
      store.setError(session.id, '');
      setRefused(true);
    },
    preflightError:
      refused && overLimit
        ? t('ragConversation.health.limit')
        : (message ?? composer.preflightError),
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
