import { useModalGlassCloseControl } from './ModalGlassCloseAction';
import type { useRetainedMeasuredModalRail } from './useRetainedMeasuredModalRail';

export interface MeasuredModalDismissal {
  readonly testID: string;
  readonly label: string;
  readonly allowEscape: boolean;
  readonly actionId?: string;
  readonly disabled?: boolean;
}

/** Readers retain their independently measured body clearance. A qualified
 * occupied rail may yield that existing escape only if its actual host rejects
 * the current plan or the plan cannot fit a whole Close target. */
export function useMeasuredModalRailDismissal(
  rail: ReturnType<typeof useRetainedMeasuredModalRail>,
  close: () => void,
  occupiedShort: boolean,
  target?: MeasuredModalDismissal,
) {
  const control = useModalGlassCloseControl({
    actionId: target?.actionId ?? 'page:measured-modal-close',
    testID: target?.testID ?? 'measured-modal-close',
    closeAccessibilityLabel: target?.label,
    disabled: target?.disabled,
    close,
    rail,
  });
  const recoverClose = Boolean(
    target?.allowEscape &&
    !target.disabled &&
    (rail || occupiedShort) &&
    !control.hasDirectRailClose,
  );
  return {
    control,
    recoverClose,
    activateAccessibilityEscape: control.activateAccessibilityEscape,
    activateRailEscape() {
      if (recoverClose && control.isRailEscapeCurrent()) close();
    },
  };
}
