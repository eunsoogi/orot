import {
  createContext,
  createElement,
  useContext,
  useMemo,
  type ReactNode,
} from 'react';

/** Opaque attachment generation for rail events and their window-owned menus. */
export const NavigationWindowActionAttachment = createContext<{
  readonly epoch: number;
  readonly isCurrent: (epoch: number) => boolean;
  readonly retainedRailActivation?: RetainedRailActivation;
}>({ epoch: 0, isCurrent: () => true });

export type RetainedRailActivation = {
  readonly revision: number;
  current(): boolean;
};

export function useRetainedRootRailActivation() {
  return useContext(NavigationWindowActionAttachment).retainedRailActivation;
}

/** Only the retained root action subtree needs this additional live proof. */
export function RetainedRootRailActionAttachment({
  validate,
  children,
}: {
  readonly validate?: RetainedRailActivation;
  readonly children: ReactNode;
}) {
  const previous = useContext(NavigationWindowActionAttachment);
  const current = useMemo(
    () =>
      validate
        ? {
            ...previous,
            isCurrent: (epoch: number) =>
              previous.isCurrent(epoch) && validate.current(),
            retainedRailActivation: validate,
          }
        : previous,
    [previous, validate],
  );
  return createElement(
    NavigationWindowActionAttachment.Provider,
    { value: current },
    children,
  );
}
