import { navigationText } from '../i18n/navigation';
import type { FloatingTopAction } from '../layout/FloatingTopActionRow';
import { pageActionDescriptor } from '../navigation/navigationActionDescriptor';
import { settleNavigationRequest } from '../navigation/nativeNavigationActions';
import type { NavigationRouteAction } from '../navigation/useNavigationPrimaryAction';

/** Close or Back, and the Save of the open panel, at the top of the editor. */
export function dietEditorTopActions({
  id: closeId,
  back,
  disabled,
  close,
  save,
  compact,
}: {
  readonly id: string;
  readonly back: boolean;
  readonly disabled: boolean;
  /** False while another place in the editor owns Close. */
  readonly close: boolean;
  readonly save?: NavigationRouteAction;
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
        ...(save
          ? [
              {
                ...pageActionDescriptor(save, disabled),
                neutralSelection: true as const,
              },
            ]
          : []),
      ]
    : [];
  const onAction = (id: string) => {
    if (id === closeId) return compact.activate();
    if (
      save &&
      compact.canActivate() &&
      !disabled &&
      !save.disabled &&
      !save.busy
    )
      settleNavigationRequest(Promise.resolve(save.onPress()));
  };
  return { actions, onAction };
}
