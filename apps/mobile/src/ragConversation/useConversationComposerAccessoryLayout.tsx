import type { ComposerInputInstance } from './ConversationComposerInput';
import { useComposerNoticeDisclosure } from './useComposerNoticeDisclosure';
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { ScrollView, StyleSheet, useWindowDimensions } from 'react-native';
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
  attachmentIdentity,
  attachmentOwner,
  editor,
  isCurrent,
}: {
  readonly warning: string;
  readonly retry: boolean;
  readonly fieldBudget?: number;
  readonly trayHeight: number;
  readonly attachmentIdentity: string;
  readonly attachmentOwner: unknown;
  readonly editor: RefObject<ComposerInputInstance | null>;
  readonly isCurrent?: () => boolean;
}) {
  const { fontScale, width } = useWindowDimensions();
  const minimum = minimumConversationComposerInputHeight(fontScale);
  const budget = Math.max(minimum, fieldBudget ?? Infinity);
  const room = budget - minimum;
  const active = Boolean(warning || retry) && Number.isFinite(room);
  const detailsOnly = active && room < detailsTargetHeight;
  const owner = JSON.stringify([warning, retry]);
  const key = JSON.stringify([
    owner,
    attachmentIdentity,
    trayHeight,
    width,
    fontScale,
  ]);
  const disclosure = useComposerNoticeDisclosure(
    owner,
    attachmentOwner,
    editor,
    isCurrent,
  );
  const sheet = disclosure.sheet;
  const inline = !sheet && !detailsOnly;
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
        warning || t('ragConversation.composer.noticeDetails')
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
            <ScrollView keyboardShouldPersistTaps="handled">
              {content}
            </ScrollView>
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

const accessoryStyles = StyleSheet.create({ boundedLane: { flexGrow: 0 } });
