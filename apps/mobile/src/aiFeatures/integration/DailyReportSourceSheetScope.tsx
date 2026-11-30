import { createContext, useMemo, useRef, type ReactNode } from 'react';
import type { ReportBookmarkVisibility } from '../../ragConversation/reportBookmarkOwnership';

type Scope = {
  readonly owner: ReportBookmarkVisibility;
  readonly claim: (retire: () => void) => () => void;
};
export const DailyReportSourceSheetScope = createContext<Scope | undefined>(
  undefined,
);

/** A second report on the same Conversation route retires the first sheet or pending handoff. */
export function DailyReportSourceSheetScopeProvider({
  owner,
  children,
}: {
  readonly owner?: ReportBookmarkVisibility;
  readonly children: ReactNode;
}) {
  const active = useRef<(() => void) | undefined>(undefined);
  const scope = useMemo<Scope | undefined>(
    () =>
      owner && {
        owner,
        claim(retire) {
          active.current?.();
          active.current = retire;
          return () => {
            if (active.current === retire) active.current = undefined;
          };
        },
      },
    [owner],
  );
  return (
    <DailyReportSourceSheetScope.Provider value={scope}>
      {children}
    </DailyReportSourceSheetScope.Provider>
  );
}
