import {
  createContext,
  useContext,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
} from 'react';
import { TextInput } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { ConversationReferenceActions } from './ConversationReferenceActions';
import { AttachmentChooserModal } from './ConversationAttachmentChooserModal';
import { ConversationComposer } from './ConversationComposer';
import type { ComposerInputInstance } from './ConversationComposerInput';
import type { ConversationSessions } from './conversationSessionTypes';

// Ordinary Conversation opts in with its own protected source owner.
export const AttachmentChooserEnabled = createContext(false);

type ReferenceSource = 'files' | 'recordings' | 'materials';
type Choice = {
  editor: ComposerInputInstance | null;
};

export function ConversationAttachmentChooser({
  composer,
  store,
  sessionId,
  isEntryCurrent,
  pick,
  photoAvailable = true,
}: {
  composer: ComponentProps<typeof ConversationComposer>;
  store: ConversationSessions;
  sessionId: number;
  isEntryCurrent?: () => boolean;
  photoAvailable?: boolean;
  pick: () => Promise<void>;
}) {
  const references = useContext(ConversationReferenceActions);
  const referencesRef = useRef(references);
  referencesRef.current = references;
  const input = useRef<ComposerInputInstance>(null);
  const owner = store.directPhotoDrafts;
  const active = useRef<{
    choice: Choice;
    outcome?: 'cancel' | 'photos' | ReferenceSource | 'handled';
  } | null>(null);
  const [sheet, setSheet] = useState<Choice | null>(null);
  const [visible, setVisible] = useState(false);
  const { photo } = composer;
  const enabled =
    photo && !composer.disabled && !composer.busy && !photo.pickerDisabled;
  const current = useCallback(
    () =>
      enabled &&
      !owner.paused() &&
      store.getSnapshot().activeId === sessionId &&
      (isEntryCurrent?.() ?? true),
    [enabled, owner, store, sessionId, isEntryCurrent],
  );
  useLayoutEffect(() => {
    const retire = () => {
      active.current = null;
      setSheet(null);
      setVisible(false);
    };
    const stop = owner.interrupt(retire);
    return () => {
      active.current = null;
      stop();
    };
  }, [owner, sessionId]);
  useLayoutEffect(() => {
    if (active.current && !current()) {
      active.current = null;
      setSheet(null);
      setVisible(false);
    }
  }, [current]);
  const open = () => {
    if (active.current || !current()) return;
    const editor = input.current;
    const choice = { editor: editor?.isFocused() ? editor : null };
    active.current = { choice };
    setSheet(choice);
    setVisible(true);
  };
  const close = (outcome: 'cancel' | 'photos' | ReferenceSource) => {
    if (!sheet || active.current?.choice !== sheet || active.current.outcome)
      return;
    active.current.outcome = outcome;
    setVisible(false);
  };
  const dismissed = async () => {
    if (!sheet || active.current?.choice !== sheet) return;
    const { outcome } = active.current;
    if (!outcome || outcome === 'handled') return;
    active.current.outcome = 'handled';
    setSheet(null);
    let openedReference = false;
    try {
      if (current() && photoAvailable && outcome === 'photos') await pick();
      // Resolve after dismissal. A retired source should restore focus, but
      // a newly presented picker must not compete with the editor keyboard.
      const openReference =
        outcome === 'cancel' || outcome === 'photos'
          ? undefined
          : referencesRef.current?.[outcome];
      if (openReference && current()) {
        openedReference = true;
        openReference();
      }
    } finally {
      if (active.current?.choice === sheet) {
        active.current = null;
        const editor = sheet.editor;
        if (
          !openedReference &&
          editor &&
          editor === input.current &&
          current() &&
          !TextInput.State.currentlyFocusedInput()
        )
          editor.focus();
      }
    }
  };
  return (
    <>
      <ConversationComposer
        {...composer}
        inputRef={input}
        photo={
          photo && {
            ...photo,
            pickerCopy: { label: t('ragConversation.attachment.open') },
            onSelect: open,
          }
        }
      />
      {sheet && (
        <AttachmentChooserModal
          visible={visible}
          cancel={() => close('cancel')}
          dismissed={dismissed}
        >
          <AppButton
            variant="list"
            title={t('ragConversation.attachment.photos')}
            disabled={!photoAvailable}
            summary={
              photoAvailable
                ? undefined
                : t('ragConversation.photo.pickerUnavailable')
            }
            onPress={() => close('photos')}
          />
          {(['files', 'recordings', 'materials', 'health'] as const).map(
            source => (
              <AppButton
                key={source}
                variant="list"
                title={t(`ragConversation.attachment.${source}`)}
                {...(source !== 'health' && references?.[source]
                  ? { onPress: () => close(source) }
                  : {
                      disabled: true,
                      summary: t('ragConversation.attachment.unavailable'),
                    })}
              />
            ),
          )}
        </AttachmentChooserModal>
      )}
    </>
  );
}
