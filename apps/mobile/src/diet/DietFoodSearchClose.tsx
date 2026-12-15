import { ModalGlassCloseAction } from '../layout/ModalGlassCloseAction';
import type { DietFoodSearchRail } from './useDietFoodSearchRail';

export function DietFoodSearchClose({
  close,
  disabled,
  testID,
  rail,
  back = false,
}: {
  close: () => void;
  disabled?: boolean;
  testID: string;
  rail?: DietFoodSearchRail;
  back?: boolean;
}) {
  return (
    <ModalGlassCloseAction
      actionId={back ? 'page:back-food-search' : 'page:close-food-search'}
      back={back}
      close={close}
      disabled={disabled}
      rail={rail}
      testID={testID}
    />
  );
}
