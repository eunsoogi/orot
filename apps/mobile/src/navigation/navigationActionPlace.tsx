import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from 'react';

/** Where one publisher's page actions sit among the actions of its route. */
export interface NavigationActionPlace {
  readonly group: number;
  readonly own: number;
}

// Only the relative order matters, so one app-wide sequence needs no cleanup.
let lastPlace = 0;
const claimNext = () => ++lastPlace;

const NavigationActionGroupContext = createContext<number | null>(null);

/**
 * Holds one place for publishers that mount late or replace each other, such as
 * a menu that gives way to Cancel. The place is claimed while rendering, before
 * any sibling publisher registers in a layout effect. An outer group wins.
 */
export function NavigationActionGroup({ children }: { children: ReactNode }) {
  const outer = useContext(NavigationActionGroupContext);
  const [place] = useState(claimNext);
  return (
    <NavigationActionGroupContext.Provider value={outer ?? place}>
      {children}
    </NavigationActionGroupContext.Provider>
  );
}

/**
 * Returns a stable reader for registration effects. The first registration
 * claims the place; it lasts until the publisher unmounts, so an action that
 * becomes disabled, busy, empty or covered returns to where it was. A person
 * must never find Delete where another action used to be.
 */
export function useNavigationActionPlace(): () => NavigationActionPlace {
  const group = useContext(NavigationActionGroupContext);
  const own = useRef<number | undefined>(undefined);
  return useCallback(() => {
    own.current ??= claimNext();
    return { group: group ?? own.current, own: own.current };
  }, [group]);
}

export function compareNavigationActionPlaces(
  left: NavigationActionPlace,
  right: NavigationActionPlace,
): number {
  return left.group - right.group || left.own - right.own;
}
