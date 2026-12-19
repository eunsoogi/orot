import { useContext, useLayoutEffect, useMemo, useRef } from 'react';
import { navigationPageOverflowAction } from '../navigation/navigationPageOverflowAction';
import { useBottomActionMenu } from '../navigation/useBottomActionMenu';
import { NavigationPrimaryActionContext } from '../navigation/useNavigationPrimaryAction';
import {
  dietHomeControlActions,
  type DietHomeControls,
} from './DietHomeHeaderControls';

export function useDietHomeCompactActions(
  controls: DietHomeControls,
  enabled: boolean,
  canPresent: (() => boolean | undefined) | undefined,
) {
  const routeKey =
    useContext(NavigationPrimaryActionContext)?.routeKey ?? 'diet';
  const receipt = useMemo(() => ({ routeKey, enabled }), [routeKey, enabled]);
  const mounted = useRef<typeof receipt | undefined>(undefined);
  useLayoutEffect(() => {
    if (!receipt.enabled) return;
    mounted.current = receipt;
    return () => {
      if (mounted.current === receipt) mounted.current = undefined;
    };
  }, [receipt]);
  const pages = enabled ? dietHomeControlActions(controls) : [];
  const open = useBottomActionMenu({
    routeKey,
    navigation: [],
    pages,
    overflowNavigationIds: [],
    overflowPageIds: pages.map(action => action.id),
    disabled: !enabled,
    onNavigation: () => {},
  });
  const onPress = () => {
    if (mounted.current === receipt && canPresent?.()) open();
  };
  return { ...navigationPageOverflowAction(onPress), onPress };
}
