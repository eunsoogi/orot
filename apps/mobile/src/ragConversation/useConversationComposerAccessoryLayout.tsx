import type { ComposerInputInstance } from './ConversationComposerInput';
import { useComposerNoticeDisclosure } from './useComposerNoticeDisclosure';
import {
  composerPhotoAccessory,
  type ComposerPhotoAccessoryInput,
} from './conversationPhotoAccessory';
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { ScrollView, StyleSheet, useWindowDimensions } from 'react-native';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { useTopActionContentTop } from '../layout/useTopActionContentTop';
import { t } from '../i18n';
import { ComposerInlineAction } from './ComposerInlineAction';
import { ConversationReferencePickerSheet } from './ConversationReferencePickerSheet';
import { minimumConversationComposerInputHeight } from './conversationComposerLayout';
import { styles } from './ConversationScreen.styles';

const detailsTargetHeight = 44;

/** Spend one shared vertical budget across the editor and the optional stack.
 * The measured cap also governs the first layout while text has not wrapped yet. */
export function useConversationComposerAccessoryLayout({
  warning,
  retry,
  fieldBudget,
  trayHeight,
  photo,
  attachmentIdentity,
  attachmentOwner,
  editor,
  isCurrent,
}: {
  readonly warning: string;
  readonly retry: boolean;
  readonly fieldBudget?: number;
  readonly trayHeight: number;
  readonly photo?: ComposerPhotoAccessoryInput;
  readonly attachmentIdentity: string;
  readonly attachmentOwner: unknown;
  readonly editor: RefObject<ComposerInputInstance | null>;
  readonly isCurrent?: () => boolean;
}) {
  const { fontScale, width } = useWindowDimensions();
  const minimum = minimumConversationComposerInputHeight(fontScale);
  const budget = Math.max(minimum, fieldBudget ?? Infinity);
  const room = budget - minimum;
  const notice = composerPhotoAccessory(photo);
  const active =
    Boolean(warning || retry || notice.label) && Number.isFinite(room);
  const detailsOnly = active && room < detailsTargetHeight;
  const owner = JSON.stringify([
    warning,
    retry,
    notice.status,
    notice.unavailable,
    notice.cleanup,
  ]);
  const cleanupOwner = notice.cleanup ? photo?.cleanupOwner : undefined;
  const disclosureOwner = useMemo(
    () => ({ attachmentOwner, cleanupOwner }),
    [attachmentOwner, cleanupOwner],
  );
  const cleanupCurrent = notice.cleanup ? photo?.isCleanupCurrent : undefined;
  const canUseNotice = cleanupCurrent
    ? () => isCurrent?.() !== false && cleanupCurrent()
    : isCurrent;
  const key = JSON.stringify([
    owner,
    attachmentIdentity,
    trayHeight,
    width,
    fontScale,
  ]);
  const disclosure = useComposerNoticeDisclosure(
    owner,
    disclosureOwner,
    editor,
    canUseNotice,
  );
  const sheet = disclosure.sheet;
  const inline = !sheet && !detailsOnly;
  const inlineRetryShown = inline && notice.cleanup && isCurrent?.() !== false;
  // A continuously displayed action keeps its receipt across size changes.
  // Moving it into Details or retiring the lane must retire old presses.
  const inlineRetry = useMemo(
    () => (inlineRetryShown ? { disclosureOwner } : undefined),
    [disclosureOwner, inlineRetryShown],
  );
  const liveInlineRetry = useRef<typeof inlineRetry>(undefined);
  useLayoutEffect(() => {
    liveInlineRetry.current = inlineRetry;
    return () => {
      liveInlineRetry.current = undefined;
    };
  }, [inlineRetry]);
  // Inline measurement keys may change inside the same window. Retiring a
  // details disclosure or returning from a hidden lane is a new presentation.
  const inlineWindow = useMemo(
    () => ({ attachmentOwner, inline }),
    [attachmentOwner, inline],
  );
  const previewWindow = sheet?.visible
    ? sheet.disclosure
    : inline
      ? inlineWindow
      : null;
  const [layout, setLayout] = useState<{ key: string; height: number }>();
  const currentKey = useRef(key);
  useLayoutEffect(() => {
    currentKey.current = key;
  }, [key]);
  const height =
    active && !detailsOnly && !disclosure.sheet
      ? Math.min(room, layout?.key === key ? layout.height : room)
      : 0;

  const opener = detailsOnly ? (
    <ComposerInlineAction
      symbolName="exclamationmark.circle"
      accessibilityLabel={
        warning || t(notice.label ?? 'ragConversation.composer.noticeDetails')
      }
      accessibilityHint={t('ragConversation.composer.noticeDetails')}
      anchorRef={disclosure.target}
      onPress={disclosure.open}
      style={[styles.composerSendSlot, styles.send]}
      testID="rag-conversation-composer-details"
    />
  ) : null;

  return {
    available: budget - (active || disclosure.sheet ? height : trayHeight),
    opener,
    previewWindow,
    retryPhotoCleanup: photo?.onRetryCleanup
      ? () => {
          if (
            (sheet
              ? disclosure.canActInSheet()
              : inlineRetry && liveInlineRetry.current === inlineRetry) &&
            canUseNotice?.() !== false
          )
            photo.onRetryCleanup?.();
        }
      : undefined,
    render(content: ReactNode, viewer?: ReactNode) {
      // An explicit open stays open if the keyboard or window changes the fit.
      if (disclosure.sheet)
        return (
          <ConversationReferencePickerSheet
            close={disclosure.close}
            visible={disclosure.sheet.visible}
            onDismiss={disclosure.dismissed}
            cancel={{
              id: 'page:close-composer-details',
              testID: 'composer-details-close',
            }}
            dockTestID="composer-details-dock"
            windowTestID="rag-conversation-composer-details"
          >
            {viewer}
            <ComposerDetailsScroll>{content}</ComposerDetailsScroll>
          </ConversationReferencePickerSheet>
        );
      if (detailsOnly) return null;
      // A warning must remeasure after relayout, not remount the same window's viewer.
      return (
        <>
          {viewer}
          {active ? (
            <ScrollView
              key={key}
              testID="rag-conversation-composer-accessories"
              keyboardShouldPersistTaps="handled"
              alwaysBounceVertical={false}
              nestedScrollEnabled
              style={[accessoryStyles.boundedLane, { maxHeight: height }]}
              onContentSizeChange={(_width, nextHeight) => {
                if (
                  currentKey.current !== key ||
                  !Number.isFinite(nextHeight) ||
                  nextHeight <= 0
                )
                  return;
                const measured = Math.ceil(nextHeight);
                setLayout(previous =>
                  previous?.key === key && previous.height === measured
                    ? previous
                    : { key, height: measured },
                );
              }}
            >
              {content}
            </ScrollView>
          ) : (
            content
          )}
        </>
      );
    },
  };
}

/** Its first row starts below the buttons of the sheet and scrolls under them. */
function ComposerDetailsScroll({ children }: { readonly children: ReactNode }) {
  const contentTop = useTopActionContentTop();
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={
        contentTop !== undefined && {
          paddingTop: contentTop - pageHeadingStyles.inset.paddingTop,
        }
      }
    >
      {children}
    </ScrollView>
  );
}

const accessoryStyles = StyleSheet.create({ boundedLane: { flexGrow: 0 } });
