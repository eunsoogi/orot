import { subscribeAppointmentChanges } from '../appointments/appointmentChangeEvents';
import { subscribeMealChanges } from '../diet/dietSession';
import { subscribeRecentMaterialChanges } from '../storage/agentMemoryVisibilityEvents';
import { subscribeChangedRecords } from '../storage/conversationChangeEvents';
import { subscribeLocalSourceDeletion } from '../storage/localDataClearEvents';

/** A memory or a record changed, on whichever screen the person did it. */
export function subscribeChangedItems(listener: () => void) {
  const stops = [
    subscribeRecentMaterialChanges(listener),
    subscribeChangedRecords(listener),
    subscribeAppointmentChanges(listener),
    subscribeMealChanges(listener),
    subscribeLocalSourceDeletion(listener),
  ];
  return () => stops.forEach(stop => stop());
}
