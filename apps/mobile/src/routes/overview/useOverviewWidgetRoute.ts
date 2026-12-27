import { useContext, useEffect, useRef, useState } from 'react';
import { NavigationContext } from '@react-navigation/native';
import { ConversationOverviewVisibility } from '../../ragConversation/ConversationOverviewContent';

/** Keep a held drag tied to the currently visible route, including loss of
 * focus that React batches with a later focus. */
export function useOverviewWidgetRoute(invalidateGeometry: () => void) {
  const navigation = useContext(NavigationContext);
  const visible = useContext(ConversationOverviewVisibility);
  const liveRoute = useRef({ navigation, visible });
  liveRoute.current = { navigation, visible };
  const routeActive = () =>
    liveRoute.current.visible &&
    liveRoute.current.navigation?.isFocused() === true;
  const [focused, setFocused] = useState(() => navigation?.isFocused());
  useEffect(() => {
    if (!navigation) return;
    const update = () => setFocused(navigation.isFocused());
    update();
    const focus = navigation.addListener('focus', update);
    const blur = navigation.addListener('blur', () => {
      if (liveRoute.current.navigation !== navigation) return;
      // Retire held and saving drags even when React batches the next focus.
      invalidateGeometry();
      update();
    });
    return () => {
      focus();
      blur();
    };
  }, [navigation, invalidateGeometry]);
  return { navigation, focused, visible, routeActive };
}
