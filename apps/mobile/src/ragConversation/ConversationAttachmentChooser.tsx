import {
  createContext,
  useContext,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
} from 'react';
import { AccessibilityInfo, TextInput, type View } from 'react-native';
import { t } from '../i18n';
import { AttachmentMenuRow } from './AttachmentMenuRow';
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
  isEntryCurrent?: (() => boolean) & { routeOwnsDraft?: () => boolean };
  photoAvailable?: boolean;
  pick: () => Promise<void>;
}) {
  const references = useContext(ConversationReferenceActions);
  const referencesRef = useRef(references);
  referencesRef.current = references;
  const anchor = useRef<React.ComponentRef<typeof View>>(null);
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
  const ownsDraft = isEntryCurrent?.routeOwnsDraft ?? isEntryCurrent;
  const ownsComposer = useCallback(
    () =>
      enabled &&
      store.getSnapshot().activeId === sessionId &&
      (ownsDraft?.() ?? true),
    [enabled, store, sessionId, ownsDraft],
  );
  useLayoutEffect(() => {
    const retire = () => {
      active.current = null;
      setSheet(null);
      setVisible(false);
    };
    const stop = owner.interrupt(() => {
      if (!owner.paused() || store.getSnapshot().activeId !== sessionId)
        retire();
    });
    return () => {
      active.current = null;
      stop();
    };
  }, [owner, sessionId, store]);
  useLayoutEffect(() => {
    if (sheet && (!active.current || !ownsComposer())) {
      active.current = null;
      setSheet(null);
      setVisible(false);
    }
  }, [ownsComposer, sheet]);
  const current = () =>
    ownsComposer() && !owner.paused() && (isEntryCurrent?.() ?? true);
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
        else if (outcome === 'cancel' && !editor && current() && anchor.current)
          AccessibilityInfo.sendAccessibilityEvent(anchor.current, 'focus');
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
            pickerAnchor: anchor,
            pickerCopy: { label: t('ragConversation.attachment.open') },
            onSelect: open,
          }
        }
      />
      {sheet && (
        <AttachmentChooserModal
          anchor={anchor}
          visible={visible}
          cancel={() => close('cancel')}
          dismissed={dismissed}
        >
          <AttachmentMenuRow
            source="photos"
            title={t('ragConversation.attachment.photos')}
            reason={
              photoAvailable
                ? undefined
                : t('ragConversation.photo.pickerUnavailable')
            }
            onPress={() => close('photos')}
          />
          {(['files', 'recordings', 'materials', 'health'] as const).map(
            source => (
              <AttachmentMenuRow
                key={source}
                source={source}
                title={t(`ragConversation.attachment.${source}`)}
                {...(source !== 'health' && references?.[source]
                  ? { onPress: () => close(source) }
                  : {
                      reason: t('ragConversation.attachment.unavailable'),
                    })}
              />
            ),
          )}
        </AttachmentChooserModal>
      )}
    </>
  );
}
