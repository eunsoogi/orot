import { createContext, useContext } from 'react';
import { useFloatingSettingsLayout } from './floatingSettingsInset';

/** True when a centred column is measured to pass beside the buttons. */
export const TopActionContentFree = createContext(false);

/** Where the first content of a modal without a title starts, inside its scroll
 * view, so the buttons cover nothing before the person scrolls. */
export function useTopActionContentTop() {
  const free = useContext(TopActionContentFree);
  const { contentTop } = useFloatingSettingsLayout();
  return free ? undefined : contentTop;
}
