import type { AppointmentRepository } from '@orot/storage';
import type { ProviderSelectionOption } from '../providers/selection/types';
import type { CalendarBridge } from '../calendar/types';
import type { CalendarAutoSyncState } from '../calendar/calendarAutoSync';

/** The app's shared sync view; `refresh` re-runs its existing calendar read. */
export type ClassificationCalendarSync = CalendarAutoSyncState & {
  readonly refresh?: () => Promise<void>;
};

export interface MedicalAppointmentClassificationScreenProps {
  readonly bridge: CalendarBridge;
  /** Classification consumes the app-owned sync snapshot without requesting Calendar access. */
  readonly calendarSync: ClassificationCalendarSync;
  readonly repository: AppointmentRepository;
  readonly selectedProvider: ProviderSelectionOption | null;
  readonly recipient: string | null;
  readonly executionAllowed?: boolean;
  /** A failed saved-provider lookup differs from a user who has not selected one yet. */
  readonly selectedProviderUnavailable?: boolean;
  readonly onOpenCalendarSettings?: () => void;
  readonly onOpenProviderSelection?: () => void;
}
