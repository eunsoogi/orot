import { useCallback, useLayoutEffect, useRef, type ReactNode } from 'react';
import { t } from '../i18n';
import {
  ConfirmActionSheetSurface,
  type ConfirmActionSheetAction,
  type ConfirmActionSheetConfirmation,
} from '../layout/ConfirmActionSheetSurface';
import { appColors } from '../layout/appColors';
import { NavigationModal } from '../navigation/NavigationModal';
import { NavigationAnchoredSheetGrabber } from '../navigation/NavigationSheetGrabber';

/** One presentation for Conversation references. Each picker still owns all reads,
 * pending selection and cancellation; native dismissal is never a selection. */
export function ConversationReferencePickerSheet({
  close,
  cancel,
  confirm,
  dockTestID,
  windowTestID,
  visible = true,
  onDismiss,
  children,
}: {
  readonly close: () => void;
  readonly cancel: Pick<ConfirmActionSheetAction, 'id' | 'testID'>;
  /** Only for pickers that attach several rows at once. */
  readonly confirm?: ConfirmActionSheetAction & {
    readonly disabled: boolean;
    readonly onPress: () => void;
  };
  readonly dockTestID: string;
  readonly windowTestID: string;
  readonly visible?: boolean;
  readonly onDismiss?: () => void;
  readonly children: ReactNode;
}) {
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const closeCurrent = useCallback(() => {
    // A swipe, accessibility escape and the close button can report the same
    // dismissal; an earlier native sheet cannot retire a newly opened picker.
    if (!active.current) return;
    active.current = false;
    close();
  }, [close]);
  const confirmation: ConfirmActionSheetConfirmation = confirm
    ? {
        confirm,
        confirmDisabled: confirm.disabled,
        onConfirm: confirm.onPress,
      }
    : {};
  return (
    <NavigationModal
      visible={visible}
      // Keep UIKit's drag path on Duo as well as regular iPhone. The measured
      // surface below decides which rail actually fits inside the modal window.
      presentationStyle="pageSheet"
      allowSwipeDismissal
      onRequestClose={closeCurrent}
      onDismiss={onDismiss}
      testID={windowTestID + '-sheet'}
    >
      <ConfirmActionSheetSurface
        backgroundColor={appColors.surface}
        cancel={{ ...cancel, label: t('ragConversation.recording.close') }}
        onCancel={closeCurrent}
        {...confirmation}
        dockTestID={dockTestID}
        windowTestID={windowTestID}
      >
        <NavigationAnchoredSheetGrabber testID={windowTestID + '-grabber'} />
        {children}
      </ConfirmActionSheetSurface>
    </NavigationModal>
  );
}
