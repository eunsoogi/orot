import {
  useModalCompactActionLane,
  useOwnedModalCompactClose,
} from '../layout/MeasuredModalRail';
import { useModalGlassCloseControl } from '../layout/ModalGlassCloseAction';
import type { NavigationRouteAction } from '../navigation/useNavigationPrimaryAction';
import type { DietFoodSearchRail } from './useDietFoodSearchRail';
import { ModalShortRailCloseEscape } from '../layout/ModalShortRailCloseEscape';
import { useMeasuredModalInlineCloseContent } from '../layout/useMeasuredModalShortCloseContent';

export function useDietEditorDismissal({
  glass,
  hidden,
  rail,
  railActions,
  preserving,
  back,
  close,
  disabled,
  id,
}: {
  glass: boolean;
  hidden?: boolean;
  rail?: DietFoodSearchRail;
  railActions?: readonly NavigationRouteAction[];
  preserving: boolean;
  back: boolean;
  close: () => void;
  disabled?: boolean;
  id: string;
}) {
  const enabled = glass && !hidden;
  const { occupiedShort } = useModalCompactActionLane();
  const compact = useOwnedModalCompactClose(
    rail,
    enabled && !rail,
    close,
    preserving,
    disabled,
    true,
  );
  const control = useModalGlassCloseControl({
    actionId: back ? 'page:back-food-search' : 'page:close-food-search',
    back,
    close,
    disabled: disabled || !enabled,
    rail,
    railActions,
    testID: id,
  });
  const recover = Boolean(
    enabled &&
    !disabled &&
    !compact.show &&
    (rail || occupiedShort) &&
    !control.hasDirectRailClose,
  );
  const body = useMeasuredModalInlineCloseContent(recover, id);
  const closeAction = control.actions[0]!;
  return {
    compact,
    control,
    escape: {
      root: body.root,
      bindLane: body.bind,
      invalidate: body.invalidate,
      accessibilityEscape: control.activateAccessibilityEscape,
      action:
        recover && body.clearance ? (
          <ModalShortRailCloseEscape
            action={closeAction}
            ownedSide={rail?.side}
            ownedAxis={rail?.ownedAxis}
            actions={rail ? control.actions : undefined}
            onAction={control.activateRailEscape}
            onClose={() => control.activateRailEscape(closeAction.id)}
            testID={id + '-short-safe-slot'}
            contentClearance={body.clearance}
          />
        ) : null,
    },
  };
}
