import '../../../test-support/mocks/ownedRepositories';
import { act, render, waitFor } from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { createAppointmentStore } from '../../../test-support/appointmentStore';
import {
  AppointmentReminderProvider,
  createAppointmentReminderRuntime,
} from '../../appointmentReminders/AppointmentReminderContext';
import { subscribeAppointmentChanges } from '../../appointments/appointmentChangeEvents';
import {
  createDietSession,
  DietSessionContext,
  useDietSession,
} from '../../diet/dietSession';
import { save as saveSource } from '../../memory/testSupport/syntheticSources';
import { appointment } from '../../nextVisitQuestions/testSupport/fixtures';
import { useOptionalRecordingSelection } from '../../recording/RecordingSelectionContext';
import { publishChangedRecord } from '../../storage/conversationChangeEvents';
import {
  isCurrentLocalRecordRepository,
  openLocalStorage,
} from '../../storage/secureDatabase';
import { conversationChangeFixture } from '../../storage/testSupport/conversationChangeFixture';
import {
  RecordSourceNavigationProvider,
  useRecordNav,
} from '../RecordSourceNavigation';
import type { AppRouteContentProps } from '../AppProps';
import { useOpenChangedItem } from '../useOpenChangedItem';

jest.mock('../recentSourceStorage', () => ({
  loadRecentSourceStorage: async () => require('../../storage/secureDatabase'),
}));

type Actions = AppRouteContentProps['actions'];
type Opens = Parameters<ReturnType<typeof useOpenChangedItem>>[0];

/** The conversation screen above the app's own navigation owners. */
async function openConversation() {
  const push = jest.fn((name: string) => ({ key: `${name}-1`, name }));
  const at = (name: string) =>
    ({ push, route: { key: `${name}-1`, name } }) as unknown as Actions;
  const store = createAppointmentStore([appointment]);
  const runtime = createAppointmentReminderRuntime(
    async () => store.repository,
  );
  const diet = createDietSession();
  let open!: (item: Opens) => void;
  let recording: ReturnType<typeof useOptionalRecordingSelection>;
  const chosen = new Map<string, string | undefined>();
  function Scene() {
    open = useOpenChangedItem(at('conversation'));
    recording = useOptionalRecordingSelection();
    return null;
  }
  /** What a screen that was opened reads as its own item. */
  function Opened({ name }: { readonly name: string }) {
    chosen.set(name, useRecordNav(at(name), true, undefined).sourceId);
    return null;
  }
  await render(
    <DietSessionContext.Provider value={diet}>
      <AppointmentReminderProvider runtime={runtime}>
        <RecordSourceNavigationProvider>
          <Scene />
          <Opened name="medical-document-detail" />
          <Opened name="saved-memory-detail" />
        </RecordSourceNavigationProvider>
      </AppointmentReminderProvider>
    </DietSessionContext.Provider>,
  );
  return {
    push,
    diet,
    runtime,
    chosen,
    recording: () => recording,
    open: (item: Opens) => act(async () => open(item)),
  };
}

test.each([
  ['document', 'medical-document-detail', 'a'],
  ['manual_history', 'saved-memory-detail', 'manual-history:a'],
  ['symptom_entry', 'saved-memory-detail', 'symptom-entry:a'],
  ['bookmark', 'saved-memory-detail', 'a'],
] as const)('a %s opens on its own screen', async (kind, route, selected) => {
  const app = await openConversation();
  await app.open({ kind, id: 'a' });
  expect(app.push).toHaveBeenLastCalledWith(route);
  expect(app.chosen.get(route)).toBe(selected);
});

test('an appointment and a meal open on their own screens', async () => {
  const app = await openConversation();
  await app.open({ kind: 'appointment', id: appointment.id });
  expect(app.push).toHaveBeenLastCalledWith('appointments');
  expect(app.runtime.targets.get('appointments-1')?.appointmentId).toBe(
    appointment.id,
  );
  await app.open({ kind: 'meal', id: 'meal-a' });
  expect(app.push).toHaveBeenLastCalledWith('diet-meal');
  expect(app.diet.getState().openMealId).toBe('meal-a');
});

test('a recording opens in its viewer', async () => {
  const f = await conversationChangeFixture();
  try {
    const id = await saveSource(f.database, 'recording');
    jest
      .mocked(openLocalStorage)
      .mockResolvedValue(createRecordRepository(f.database));
    jest.mocked(isCurrentLocalRecordRepository).mockReturnValue(true);
    const app = await openConversation();
    await app.open({ kind: 'recording', id });
    await waitFor(() =>
      expect(app.push).toHaveBeenLastCalledWith('recording-review'),
    );
    expect(app.recording()?.selection?.summary.source.id).toBe(id);
  } finally {
    f.close();
  }
});

test.each([
  ['recording', 'saved-recordings'],
  ['document', 'medical-documents'],
] as const)('an unknown %s opens the list of them', async (kind, route) => {
  const app = await openConversation();
  await app.open({ kind });
  expect(app.push).toHaveBeenLastCalledWith(route);
});

test('a changed appointment reaches the open lists and its reminder', async () => {
  const { runtime } = await openConversation();
  const reconcile = jest
    .spyOn(runtime.coordinator, 'reconcile')
    .mockResolvedValue();
  const listed = jest.fn();
  const stop = subscribeAppointmentChanges(async repository =>
    listed((await repository.list()).map(({ id }) => id)),
  );
  try {
    await act(async () => publishChangedRecord('appointment'));
    expect(listed).toHaveBeenCalledWith([appointment.id]);
    expect(reconcile).toHaveBeenCalledTimes(1);
  } finally {
    stop();
  }
});

test('a changed meal is read again by the open meal screens', async () => {
  let revision = -1;
  function Meals() {
    revision = useDietSession()[0].revision;
    return null;
  }
  await render(<Meals />);
  const before = revision;
  await act(async () => publishChangedRecord('meal'));
  expect(revision).toBe(before + 1);
});
