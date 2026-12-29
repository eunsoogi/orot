import type {
  NavigationRoute,
  OwnedNavigationRoute,
} from './navigationController';
import type { NavigationLeaveGuardOptions } from './navigationLeaveGuard';

/** An execution guard may expose the same route selection without the OS phase. */
export type RetainedRouteActionAuthority = (() => boolean) & {
  readonly presentationCurrent?: () => boolean;
  /** The stored data was cleared or replaced under the screen that shows it. */
  readonly dataRevoked?: () => boolean;
};

export interface NavigationRouteOwnership {
  readonly isCurrent: () => boolean;
  // The visible route can still own its presentation while a leave decision is pending.
  readonly isRouteActive?: () => boolean;
  readonly isRetained?: () => boolean;
  readonly subscribe: (listener: () => void) => () => void;
}

/** Route actions retain their owning controller and leave-state contract. */
export interface NavigationRouteActions<Name extends string> {
  readonly route: NavigationRoute<Name>;
  readonly ownership?: NavigationRouteOwnership;
  readonly onBack: () => Promise<boolean>;
  readonly onHome: () => Promise<boolean>;
  readonly push: (name: Name) => NavigationRoute<Name> | null;
  readonly pushOwned?: (name: Name) => OwnedNavigationRoute<Name> | null;
  readonly replace: (name: Name) => NavigationRoute<Name> | null;
  readonly registerLeaveState: (
    source: NavigationLeaveStateSource<Name>,
  ) => () => void;
}

export type NavigationLeaveStateSource<Name extends string> = Pick<
  NavigationLeaveGuardOptions<Name>,
  'readState'
> &
  Partial<Pick<NavigationLeaveGuardOptions<Name>, 'confirm' | 'stopRecording'>>;
