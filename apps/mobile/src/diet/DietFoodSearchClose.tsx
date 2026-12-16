import { ModalGlassCloseAction } from '../layout/ModalGlassCloseAction';
import type { NavigationRouteAction } from '../navigation/useNavigationPrimaryAction';
import type { DietFoodSearchRail } from './useDietFoodSearchRail';

export function DietFoodSearchClose({
  close,
  disabled,
  testID,
  rail,
  railActions,
  back = false,
}: {
  close: () => void;
  disabled?: boolean;
  testID: string;
  rail?: DietFoodSearchRail;
  railActions?: readonly NavigationRouteAction[];
  back?: boolean;
}) {
  return (
    <ModalGlassCloseAction
      actionId={back ? 'page:back-food-search' : 'page:close-food-search'}
      back={back}
      close={close}
      disabled={disabled}
      rail={rail}
      railActions={railActions}
      testID={testID}
    />
  );
}
