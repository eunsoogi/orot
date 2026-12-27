import type {
  NavigationLeaveGuard,
  NavigationTransition,
} from './navigationController';

export type NavigationLeaveReason =
  'unsaved-changes' | 'recording' | 'ongoing-operation';

export type NavigationLeaveOperationKind = 'account-connection';

export type NavigationBackgroundOperationKind = 'common-observation-import';

export interface NavigationLeaveState {
  // Explicitly denies leaving when the screen's existing behavior disallows it.
  readonly canLeave?: boolean;
  // The denial only lasts while the screen reads its own state after opening.
  // Leaving stays denied, but the buttons keep their look instead of flashing.
  readonly leavePending?: boolean;
  readonly hasUnsavedChanges: boolean;
  readonly isRecording: boolean;
  // Set only when the route's existing exit cleanup interrupts this operation.
  readonly hasOngoingOperation: boolean;
  // Optional kind selects precise copy without changing the shared guard reason.
  readonly ongoingOperationKind?: NavigationLeaveOperationKind;
  // Informational work that is allowed to continue after the route is left.
  readonly backgroundOperationKind?: NavigationBackgroundOperationKind;
  // Increment on any draft or activity change so an open prompt cannot approve stale state.
  readonly revision: number;
  // Increment for draft or transcript content changes, including finalized recording output.
  readonly inputRevision: number;
}

export interface NavigationLeaveConfirmation<
  Name extends string,
> extends NavigationTransition<Name> {
  readonly reasons: readonly NavigationLeaveReason[];
  readonly ongoingOperationKind?: NavigationLeaveOperationKind;
  readonly onExplicitDecline?: () => void;
}

export interface NavigationLeaveGuardOptions<Name extends string> {
  readonly readState: () => NavigationLeaveState;
  readonly confirm: (
    request: NavigationLeaveConfirmation<Name>,
  ) => boolean | Promise<boolean>;
  // Resolve after readState exposes the stopped state and any finalized input.
  readonly stopRecording?: () => Promise<void>;
}

export function createNavigationLeaveGuard<Name extends string>(
  options: NavigationLeaveGuardOptions<Name>,
): NavigationLeaveGuard<Name> {
  return async (transition, onExplicitDecline) => {
    const initial = options.readState();
    if (initial.canLeave === false) return false;
    const reasons: NavigationLeaveReason[] = [];
    if (initial.hasUnsavedChanges) reasons.push('unsaved-changes');
    if (initial.isRecording) reasons.push('recording');
    if (initial.hasOngoingOperation) reasons.push('ongoing-operation');
    if (reasons.length === 0) return true;

    const approved = await options.confirm({
      ...transition,
      reasons,
      ongoingOperationKind: initial.ongoingOperationKind,
      ...(onExplicitDecline ? { onExplicitDecline } : {}),
    });
    if (!approved) return false;

    const current = options.readState();
    if (
      current.revision !== initial.revision ||
      current.inputRevision !== initial.inputRevision ||
      current.canLeave !== initial.canLeave ||
      current.hasUnsavedChanges !== initial.hasUnsavedChanges ||
      current.isRecording !== initial.isRecording ||
      current.hasOngoingOperation !== initial.hasOngoingOperation ||
      current.ongoingOperationKind !== initial.ongoingOperationKind ||
      current.backgroundOperationKind !== initial.backgroundOperationKind
    ) {
      return false;
    }

    if (initial.isRecording) {
      if (!options.stopRecording) return false;
      try {
        await options.stopRecording();
      } catch {
        return false;
      }

      const afterStop = options.readState();
      if (
        afterStop.isRecording ||
        afterStop.canLeave === false ||
        afterStop.inputRevision !== current.inputRevision ||
        afterStop.hasUnsavedChanges !== current.hasUnsavedChanges ||
        afterStop.hasOngoingOperation !== current.hasOngoingOperation ||
        afterStop.ongoingOperationKind !== current.ongoingOperationKind ||
        afterStop.backgroundOperationKind !== current.backgroundOperationKind
      ) {
        return false;
      }
    }
    return true;
  };
}
