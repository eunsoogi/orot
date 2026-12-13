import {
  createContext,
  useContext,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
} from 'react';
import { ScrollView, StyleSheet, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { NavigationModal } from '../navigation/NavigationModal';
import { ConversationReferenceActions } from './ConversationReferenceActions';
import { ConversationComposer } from './ConversationComposer';
import type { ComposerInputInstance } from './ConversationComposerInput';
import type { ConversationSessions } from './conversationSessionTypes';

// Ordinary Conversation opts in with its own protected source owner.
export const AttachmentChooserEnabled = createContext(false);

type ReferenceSource = 'recordings' | 'materials';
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
    try {
      if (current() && photoAvailable && outcome === 'photos') await pick();
      if (current() && (outcome === 'recordings' || outcome === 'materials'))
        references?.[outcome]();
    } finally {
      if (active.current?.choice === sheet) {
        active.current = null;
        const editor = sheet.editor;
        if (
          outcome !== 'recordings' &&
          outcome !== 'materials' &&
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
        <NavigationModal
          testID="conversation-attachment-sheet"
          visible={visible}
          presentationStyle="pageSheet"
          onRequestClose={() => close('cancel')}
          onDismiss={dismissed}
        >
          <SafeAreaView
            style={styles.surface}
            accessibilityViewIsModal
            onAccessibilityEscape={() => close('cancel')}
          >
            <ScrollView
              contentContainerStyle={styles.content}
              keyboardShouldPersistTaps="handled"
            >
              <AppText accessibilityRole="header" style={styles.title}>
                {t('ragConversation.attachment.open')}
              </AppText>
              <AppButton
                variant="list"
                title={t('ragConversation.attachment.photos')}
                disabled={!photoAvailable}
                onPress={() => close('photos')}
              />
              {(['files', 'recordings', 'materials', 'health'] as const).map(
                source => (
                  <AppButton
                    key={source}
                    variant="list"
                    title={t(`ragConversation.attachment.${source}`)}
                    {...(references &&
                    (source === 'recordings' || source === 'materials')
                      ? { onPress: () => close(source) }
                      : {
                          disabled: true,
                          summary: t('ragConversation.attachment.unavailable'),
                        })}
                  />
                ),
              )}
              <AppButton
                variant="cancel"
                title={t('ragConversation.photo.consentCancel')}
                onPress={() => close('cancel')}
              />
            </ScrollView>
          </SafeAreaView>
        </NavigationModal>
      )}
    </>
  );
}
const styles = StyleSheet.create({
  surface: { flex: 1, backgroundColor: appColors.surface },
  content: {
    padding: appSpacing.lg,
    gap: appSpacing.sm,
    maxWidth: 600,
    width: '100%',
    alignSelf: 'center',
  },
  title: {
    color: appColors.text,
    fontSize: appFontSizes.title2,
    fontWeight: '600',
  },
});
