import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import { AppState, ScrollView, StyleSheet, type Text } from 'react-native';
import { t } from '../i18n';
import { navigationText } from '../i18n/navigation';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { appSpacing } from '../layout/appSpacing';
import { useAccessibilityFocus } from '../layout/useAccessibilityFocus';
import type { confirmHistorySave } from '../ragConversation/confirmHistorySave';

type Decision = {
  text: string;
  finish(approved: boolean): void;
};
type SaveNotice = { close(): void };
/** What the call surface asks or tells about a save. */
type LiveSaveSurface = Decision | SaveNotice;

/** An old button retains only its own decision, even after another call opens.
 * Audio may continue under CallKit, but a local save always needs foreground UI. */
export function useLiveActionConfirmation() {
  const pending = useRef<Decision | undefined>(undefined);
  const revision = useRef(0);
  const [decision, show] = useState<Decision>();
  // Whether the person still expects the last question to have saved something:
  // they pressed Save, or it ended by itself around an app switch.
  const expected = useRef(false);
  const [unsaved, tell] = useState(false);
  useEffect(() => {
    const subscription = subscribeToAppStateChanges(state => {
      if (state !== 'active') revision.current++;
      else if (pending.current) show({ ...pending.current });
    });
    return () => {
      subscription.remove();
      pending.current?.finish(false);
    };
  }, []);
  const confirm = useCallback<typeof confirmHistorySave>((text, signal) => {
    if (
      pending.current ||
      signal.aborted ||
      !text.trim() ||
      AppState.currentState !== 'active'
    )
      return Promise.resolve(false);
    return new Promise<boolean>(resolve => {
      const asked = revision.current;
      const cancel = () => {
        const left = asked !== revision.current;
        next.finish(false);
        expected.current = left;
      };
      const next: Decision = {
        text,
        finish(approved) {
          if (pending.current !== next) return;
          pending.current = undefined;
          expected.current = approved;
          signal.removeEventListener('abort', cancel);
          show(undefined);
          resolve(
            approved && !signal.aborted && AppState.currentState === 'active',
          );
        },
      };
      pending.current = next;
      expected.current = false;
      tell(false);
      signal.addEventListener('abort', cancel, { once: true });
      show(next);
    });
  }, []);
  /** The save stored nothing and the call could not say so. */
  const reportUnsaved = useCallback(() => {
    if (pending.current || !expected.current) return;
    expected.current = false;
    tell(true);
  }, []);
  const closeNotice = useCallback(() => {
    expected.current = false;
    tell(false);
  }, []);
  // An active system call can keep waiting. Never accept a delayed press
  // from the previous foreground or cancel a decision just for switching apps.
  const stamp = revision.current;
  return {
    confirm,
    reportUnsaved,
    closeNotice,
    notice: unsaved ? { close: closeNotice } : undefined,
    decision: decision && {
      text: decision.text,
      finish(approved: boolean) {
        if (stamp === revision.current && AppState.currentState === 'active')
          decision.finish(approved);
      },
    },
  };
}

/** Takes the place of the question, so the person sees what became of it even
 * when the call ended or its assistant can no longer answer. */
function LiveSaveNotice({ notice }: { notice: SaveNotice }) {
  const heading = useAccessibilityFocus<ComponentRef<typeof Text>>('unsaved');
  return (
    <ScrollView
      testID="voice-save-notice"
      style={styles.frame}
      contentContainerStyle={styles.content}
      onAccessibilityEscape={notice.close}
    >
      <AppText ref={heading} accessibilityRole="header">
        {t('ragConversation.voice.unsavedTitle')}
      </AppText>
      <AppText>{t('ragConversation.voice.unsavedMessage')}</AppText>
      <AppButton
        title={t('ragConversation.voice.unsavedClose')}
        testID="voice-save-notice-close"
        onPress={notice.close}
      />
    </ScrollView>
  );
}

/** Ask for a decision or tell that a save did not happen. */
export function LiveActionConfirmation({
  decision,
}: {
  decision: LiveSaveSurface;
}) {
  return 'close' in decision ? (
    <LiveSaveNotice notice={decision} />
  ) : (
    <LiveSaveQuestion decision={decision} />
  );
}

// Only the middle of the call scrolls. Mute and End remain on the call surface.
function LiveSaveQuestion({ decision }: { decision: Decision }) {
  const heading = useAccessibilityFocus<ComponentRef<typeof Text>>('save');
  return (
    <ScrollView
      style={styles.frame}
      contentContainerStyle={styles.content}
      onAccessibilityEscape={() => decision.finish(false)}
    >
      <AppText ref={heading} accessibilityRole="header">
        {t('historyDisplay.saveTitle')}
      </AppText>
      <AppText>{decision.text}</AppText>
      <AppButton
        title={navigationText.cancel.label}
        variant="cancel"
        testID="voice-action-cancel"
        onPress={() => decision.finish(false)}
      />
      <AppButton
        title={navigationText.save}
        testID="voice-action-save"
        onPress={() => decision.finish(true)}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  frame: { flex: 1, minHeight: 0, width: '100%' },
  content: { flexGrow: 1, justifyContent: 'center', gap: appSpacing.md },
});

/** Return focus to the call only when leaving a decision on that call. */
export function useCallStatusFocus(visible: boolean, confirming: boolean) {
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (!visible || confirming) setAsked(visible && confirming);
  }, [visible, confirming]);
  return useAccessibilityFocus<ComponentRef<typeof Text>>(
    asked && !confirming && visible ? 'return' : null,
  );
}
