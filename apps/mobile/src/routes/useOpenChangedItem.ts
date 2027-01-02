import { useAppointmentReminderRuntime } from '../appointmentReminders/AppointmentReminderContext';
import { createReminderVisitOpener } from '../appointmentReminders/reminderVisitOpener';
import { openMealDetail } from '../diet/dietMealNavigation';
import { useDietSession } from '../diet/dietSession';
import type { ConversationChange } from '../storage/conversationChangeLines';
import type { AppRouteContentProps } from './AppProps';
import { symptomDetail, useRecordNav } from './RecordSourceNavigation';
import { readSelectedRecentRecording } from './recentSourceReader';

/** Opens what a status line of an answer is about, on its own screen. A
 * recording or a document without a known identity opens the list of them. */
export function useOpenChangedItem(actions: AppRouteContentProps['actions']) {
  const { openMemory, openDocument, openRecentRecording } = useRecordNav(
    actions,
    true,
    undefined,
  );
  const reminders = useAppointmentReminderRuntime();
  const [, diet] = useDietSession();
  const isCurrent = () => actions.ownership?.isCurrent() ?? true;
  const openAppointment = async (id: string) => {
    const appointment = (await reminders?.list())?.find(row => row.id === id);
    if (!isCurrent()) return;
    const opened =
      reminders &&
      appointment &&
      createReminderVisitOpener({
        controller: actions,
        runtime: reminders,
        routeIsCurrent: isCurrent,
        onBusy: () => {},
      })(appointment);
    if (!opened) actions.push('appointments');
  };
  const openRecording = async (id: string) => {
    const source = await readSelectedRecentRecording(id, undefined, isCurrent);
    if (!isCurrent()) return;
    if (source) openRecentRecording(source);
    else actions.push('saved-recordings');
  };
  return ({ kind, id }: NonNullable<ConversationChange['opens']>) => {
    if (!isCurrent()) return;
    if (id === undefined) {
      actions.push(
        kind === 'recording' ? 'saved-recordings' : 'medical-documents',
      );
      return;
    }
    switch (kind) {
      case 'recording':
        openRecording(id).catch(() => actions.push('saved-recordings'));
        return;
      case 'document':
        openDocument?.(id);
        return;
      case 'appointment':
        openAppointment(id).catch(() => actions.push('appointments'));
        return;
      case 'meal':
        openMealDetail(diet, name => actions.push(name), id);
        return;
      case 'bookmark':
        openMemory?.(id);
        return;
      default:
        openMemory?.(
          `${kind === 'symptom_entry' ? symptomDetail : 'manual-history:'}${id}`,
        );
    }
  };
}
