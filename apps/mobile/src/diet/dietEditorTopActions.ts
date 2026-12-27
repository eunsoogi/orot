import { navigationText } from '../i18n/navigation';
import type { FloatingTopAction } from '../layout/FloatingTopActionRow';
import { pageActionDescriptor } from '../navigation/navigationActionDescriptor';
import { settleNavigationRequest } from '../navigation/nativeNavigationActions';
import type { NavigationRouteAction } from '../navigation/useNavigationPrimaryAction';

/** Close or Back, and what the side rail shows for the open panel, in its order. */
export function dietEditorTopActions({
  id: closeId,
  back,
  disabled,
  close,
  panel,
  compact,
}: {
  readonly id: string;
  readonly back: boolean;
  readonly disabled: boolean;
  /** False while another place in the editor owns Close. */
  readonly close: boolean;
  readonly panel: readonly NavigationRouteAction[];
  readonly compact: {
    readonly activate: () => void;
    readonly canActivate: () => boolean;
  };
}) {
  const label = back ? navigationText.back : navigationText.close;
  const actions: FloatingTopAction[] = close
    ? [
        {
          id: closeId,
          label: label.label,
          accessibilityLabel: label.accessibilityLabel,
          systemImageName: back ? 'chevron.backward' : 'xmark',
          disabled,
          testID: closeId,
        },
        ...panel.map(action => ({
          ...pageActionDescriptor(action, disabled),
          neutralSelection: action.destructive ? undefined : (true as const),
        })),
      ]
    : [];
  const onAction = (id: string) => {
    if (id === closeId) return compact.activate();
    const action = panel.find(item => 'page:' + item.id === id);
    if (
      action &&
      compact.canActivate() &&
      !disabled &&
      !action.disabled &&
      !action.busy
    )
      settleNavigationRequest(Promise.resolve(action.onPress()));
  };
  return { actions, onAction };
}
