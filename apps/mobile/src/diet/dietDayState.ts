import type { DietDayAdmission } from './dietDayHandoff';
import type { DietDayPresentation } from './dietDayPresentation';
import type { DietDay, DietRepository } from './dietRepository';
import type { DietSession } from './dietSession';

export type DietDayState =
  | { readonly status: 'loading' }
  | { readonly status: 'error' }
  | {
      readonly status: 'ready';
      readonly day: DietDay;
      readonly date: string;
    };

export interface DietDayOptions {
  readonly offer?: DietSession;
  readonly adopt?: DietSession;
  readonly canPresent?: () => boolean;
  readonly protectReady?: boolean;
  readonly remember?: boolean;
}

export interface SettledDietDay {
  repository: DietRepository;
  date: string;
  state: DietDayState;
  revision: number;
  admission?: DietDayAdmission;
  presentation?: DietDayPresentation;
}
