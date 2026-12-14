import { optionalNativeModule } from '../native/requireNativeModule';

/** Shared EventKit lookup. Each caller retains its own access checks and read timing. */
export function optionalEventKitCalendarModule<T extends object>():
  T | undefined {
  return optionalNativeModule<T>('EventKitCalendarModule');
}

/** The native calendar's display language is metadata, not an event or authorization query. */
export function nativeCalendarDisplayLanguage(): unknown {
  return optionalEventKitCalendarModule<{
    readonly calendarDisplayLanguage?: unknown;
  }>()?.calendarDisplayLanguage;
}
