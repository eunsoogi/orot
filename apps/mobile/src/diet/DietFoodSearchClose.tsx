import {
  ModalGlassCloseAction,
  ModalGlassCloseSurface,
  type useModalGlassCloseControl,
} from '../layout/ModalGlassCloseAction';
import type { NavigationRouteAction } from '../navigation/useNavigationPrimaryAction';
import type { DietFoodSearchRail } from './useDietFoodSearchRail';

export function DietFoodSearchClose(
  props:
    | { readonly control: ReturnType<typeof useModalGlassCloseControl> }
    | {
        close: () => void;
        disabled?: boolean;
        testID: string;
        rail?: DietFoodSearchRail;
        railActions?: readonly NavigationRouteAction[];
        back?: boolean;
      },
) {
  if ('control' in props)
    return <ModalGlassCloseSurface control={props.control} />;
  const { close, disabled, testID, rail, railActions, back = false } = props;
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
