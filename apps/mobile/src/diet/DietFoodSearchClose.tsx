import {
  useModalGlassCloseControl,
  ModalGlassCloseSurface,
} from '../layout/ModalGlassCloseAction';
import type { NavigationRouteAction } from '../navigation/useNavigationPrimaryAction';
import type { DietFoodSearchRail } from './useDietFoodSearchRail';

interface DietFoodSearchCloseProps {
  close: () => void;
  disabled?: boolean;
  testID: string;
  rail?: DietFoodSearchRail;
  railActions?: readonly NavigationRouteAction[];
  back?: boolean;
}

export function useDietFoodSearchClose({
  close,
  disabled,
  testID,
  rail,
  railActions,
  back = false,
}: DietFoodSearchCloseProps) {
  return useModalGlassCloseControl({
    actionId: back ? 'page:back-food-search' : 'page:close-food-search',
    back,
    close,
    disabled,
    rail,
    railActions,
    testID,
  });
}

/** Standalone consumers use the very same control owner and presentation. */
export function DietFoodSearchClose(props: DietFoodSearchCloseProps) {
  const control = useDietFoodSearchClose(props);
  return <ModalGlassCloseSurface control={control} />;
}
