import { ModalShortRailCloseEscape } from '../layout/ModalShortRailCloseEscape';
import { useMeasuredModalShortCloseContent } from '../layout/useMeasuredModalShortCloseContent';
import { FloatingModalActionHeader } from '../layout/FloatingModalActionHeader';
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  MeasuredModalCloseButton,
  MeasuredModalGeometry,
  useMeasuredModalClosePlacement,
  useMeasuredModalPresentation,
} from '../layout/MeasuredModalRail';
import { appColors } from '../layout/appColors';
import { t } from '../i18n';
import { watchEncounterOperation } from '../encounterReview/encounterOperation';
import {
  ConversationA2UILocalDraftOwner,
  useOwnedConversationA2UIStamp,
} from './conversationA2UILocalDraftOwner';
import type { ConversationA2UINode } from './conversationA2UI';
import type { createConversationA2UIModalArbiter } from './conversationA2UIModalArbiter';
import { appSpacing } from '../layout/appSpacing';

export const ConversationA2UIModalRoot = createContext<
  ConversationA2UINode | undefined
>(undefined);

export const ConversationA2UIModalAdmission = createContext<
  ReturnType<typeof createConversationA2UIModalArbiter> | undefined
>(undefined);

export function ConversationA2UIModal({
  trigger,
  panel,
}: {
  readonly trigger: ReactNode;
  readonly panel: ReactNode;
}) {
  const root = useContext(ConversationA2UIModalRoot);
  const admission = useContext(ConversationA2UIModalAdmission);
  const owner = useContext(ConversationA2UILocalDraftOwner);
  const stamp = useOwnedConversationA2UIStamp(owner, root, Boolean(root));
  const [open, setOpen] = useState<{
    controller: AbortController;
    root: ConversationA2UINode;
    stamp: string;
  }>();
  const attempt = useRef<AbortController>(undefined);
  const mounted = useRef(false);
  const close = useCallback(
    (expected?: AbortController) => {
      const pending = attempt.current;
      if (expected && pending !== expected) return;
      attempt.current = undefined;
      if (pending) {
        if (admission) admission.release(pending);
        else pending.abort();
      }
      if (mounted.current) setOpen(undefined);
    },
    [admission],
  );
  useLayoutEffect(() => {
    mounted.current = true;
    const stop = owner?.subscribe(() => {
      if (!root || !stamp || owner.surface(root) !== stamp) close();
    });
    return () => {
      mounted.current = false;
      stop?.();
      close();
    };
  }, [close, owner, root, stamp]);
  if (!root || !stamp || !owner)
    return (
      <>
        {trigger}
        {panel}
      </>
    );
  const start = async () => {
    if (
      owner.canAct?.() === false ||
      attempt.current ||
      !mounted.current ||
      owner.surface(root) !== stamp
    )
      return;
    const controller = admission ? admission.acquire() : new AbortController();
    if (!controller) return;
    attempt.current = controller;
    const current = () =>
      mounted.current &&
      attempt.current === controller &&
      !controller.signal.aborted &&
      (!admission || admission.owns(controller)) &&
      owner.surface(root) === stamp;
    const lease = watchEncounterOperation(controller.signal, current);
    if (!lease) {
      close(controller);
      return;
    }
    lease.signal.addEventListener(
      'abort',
      () => {
        close(controller);
      },
      { once: true },
    );
    if ((await lease.confirm()) && owner.canAct?.() !== false && current())
      setOpen({ controller, root, stamp });
    else close(controller);
  };
  const visible =
    open?.root === root &&
    open.stamp === stamp &&
    !open.controller.signal.aborted &&
    owner.surface(root) === stamp;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        onPress={start}
        testID="conversation-a2ui-open-modal"
      >
        {trigger}
      </Pressable>
      {visible ? (
        <ConversationA2UIModalView
          close={() => close(open.controller)}
          panel={panel}
        />
      ) : null}
    </>
  );
}

function ConversationA2UIModalView({
  close,
  panel,
}: {
  readonly close: () => void;
  readonly panel: ReactNode;
}) {
  const { fullWindow, modalProps } = useMeasuredModalPresentation();
  return (
    <Modal visible onRequestClose={close} animationType="none" {...modalProps}>
      <MeasuredModalGeometry>
        <ConversationA2UIModalBody
          close={close}
          panel={panel}
          fullWindow={fullWindow}
        />
      </MeasuredModalGeometry>
    </Modal>
  );
}

function ConversationA2UIModalBody({
  close,
  panel,
  fullWindow,
}: {
  readonly close: () => void;
  readonly panel: ReactNode;
  readonly fullWindow: boolean;
}) {
  const insets = useSafeAreaInsets();
  const { rail, showCompactClose, occupiedShort, activateCompactClose } =
    useMeasuredModalClosePlacement(appSpacing.xl, close, fullWindow);
  const label = t('savedMemory.close');
  const recoverClose = fullWindow && !rail && occupiedShort;
  const body = useMeasuredModalShortCloseContent(recoverClose, panel);
  return (
    <View
      accessibilityViewIsModal
      ref={body.root}
      onLayout={recoverClose ? body.invalidate : undefined}
      onAccessibilityEscape={close}
      style={styles.window}
    >
      <View
        style={[
          styles.sheet,
          fullWindow && {
            paddingTop: Math.max(insets.top, appSpacing.xl),
            paddingBottom: Math.max(insets.bottom, appSpacing.xl),
          },
          rail?.content,
        ]}
      >
        {showCompactClose && (
          <FloatingModalActionHeader
            includeSideInsets
            label={label}
            onPress={activateCompactClose}
            testID="conversation-a2ui-close-modal"
          />
        )}
        <ScrollView
          ref={body.scroll}
          onLayout={recoverClose ? body.invalidate : undefined}
          onContentSizeChange={recoverClose ? body.invalidate : undefined}
          onScroll={recoverClose ? body.onScroll : undefined}
          bounces={recoverClose ? false : undefined}
        >
          {panel}
        </ScrollView>
      </View>
      {recoverClose && body.clearance && (
        <ModalShortRailCloseEscape
          action={{
            id: 'page:a2ui-close',
            label,
            accessibilityLabel: label,
            testID: 'conversation-a2ui-close-modal',
          }}
          onClose={close}
          testID="conversation-a2ui-close-escape"
          contentClearance={body.clearance}
        />
      )}
      {rail && (
        <MeasuredModalCloseButton
          measurement={rail}
          close={close}
          label={label}
          testID="conversation-a2ui-close-modal"
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  window: { flex: 1, backgroundColor: appColors.background },
  sheet: { flex: 1, padding: appSpacing.xl },
});
