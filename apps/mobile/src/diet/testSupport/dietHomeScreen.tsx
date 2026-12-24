import { useContext, type ComponentProps } from 'react';
import { FloatingTopActionRow } from '../../layout/FloatingTopActionRow';
import { pageActionDescriptor } from '../../navigation/navigationActionDescriptor';
import { settleNavigationRequest } from '../../navigation/nativeNavigationActions';
import { destructiveActionLast } from '../../navigation/navigationPinnedAction';
import {
  NavigationPrimaryActionContext,
  useNavigationPrimaryActionHost,
} from '../../navigation/useNavigationPrimaryAction';
import { DietHomeRoute } from '../DietHomeRoute';

/**
 * Diet home with its registered buttons in the row that the navigation shell
 * draws at the top. Under a host of the test's own it is Diet home alone.
 */
export function DietHomeScreen(props: ComponentProps<typeof DietHomeRoute>) {
  const outer = useContext(NavigationPrimaryActionContext);
  const { host, actions } = useNavigationPrimaryActionHost('diet');
  if (outer) return <DietHomeRoute {...props} />;
  const row = destructiveActionLast(actions);
  return (
    // Like the shell, a covered tab has no host, which retires its buttons.
    <NavigationPrimaryActionContext.Provider
      value={props.active === false ? null : host}
    >
      <DietHomeRoute {...props} />
      <FloatingTopActionRow
        actions={row.map(action => pageActionDescriptor(action, false))}
        onAction={id => {
          const pressed = row.find(action => 'page:' + action.id === id);
          settleNavigationRequest(Promise.resolve(pressed?.onPress()));
        }}
        top={0}
        trailing={0}
        testID="diet-top-actions"
      />
    </NavigationPrimaryActionContext.Provider>
  );
}
