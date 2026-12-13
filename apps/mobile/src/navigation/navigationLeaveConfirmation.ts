import { confirmDialog } from '../ui/confirmDialog';
import { navigationText } from '../i18n/navigation';
import type { NavigationLeaveConfirmation } from './navigationLeaveGuard';

type LeaveCopy = {
  readonly title: string;
  readonly message: string;
  readonly confirm: string;
  readonly cancel: string;
};

function copyForReasons(request: NavigationLeaveConfirmation<string>) {
  const { reasons } = request;
  const hasUnsavedChanges = reasons.includes('unsaved-changes');
  const isRecording = reasons.includes('recording');
  const hasOngoingOperation = reasons.includes('ongoing-operation');
  const isAccountConnection =
    hasOngoingOperation &&
    request.ongoingOperationKind === 'account-connection';

  if (isAccountConnection && hasUnsavedChanges && isRecording) {
    return navigationText.leaveUnsavedRecordingAndAccountConnection;
  }
  if (isAccountConnection && hasUnsavedChanges) {
    return navigationText.leaveUnsavedAndAccountConnection;
  }
  if (isAccountConnection && isRecording) {
    return navigationText.leaveRecordingAndAccountConnection;
  }
  if (isAccountConnection) return navigationText.leaveAccountConnection;

  if (hasOngoingOperation && hasUnsavedChanges && isRecording) {
    return navigationText.leaveUnsavedRecordingAndOperation;
  }
  if (hasOngoingOperation && hasUnsavedChanges) {
    return navigationText.leaveUnsavedAndOperation;
  }
  if (hasOngoingOperation && isRecording) {
    return navigationText.leaveRecordingAndOperation;
  }
  if (hasOngoingOperation) return navigationText.leaveOngoingOperation;
  if (hasUnsavedChanges && isRecording) {
    return navigationText.leaveUnsavedAndRecording;
  }
  if (hasUnsavedChanges) return navigationText.leaveUnsaved;
  return navigationText.leaveRecording;
}

export function confirmNavigationLeave<Name extends string>(
  request: NavigationLeaveConfirmation<Name>,
): Promise<boolean> {
  if (request.reasons.length === 0) return Promise.resolve(true);

  const copy: LeaveCopy = copyForReasons(request);
  return confirmDialog({
    title: copy.title,
    message: copy.message,
    cancelLabel: copy.cancel,
    confirmLabel: copy.confirm,
    tone: 'destructive',
    onExplicitDecline: request.onExplicitDecline,
  });
}
