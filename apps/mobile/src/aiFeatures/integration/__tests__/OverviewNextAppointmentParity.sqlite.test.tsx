import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import { act, render, screen } from '@testing-library/react-native';
import { NativeModules } from 'react-native';
import {
  createAppointmentRepository,
  createRecordRepository,
} from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationToolBundle } from '../../../conversationTools/conversationToolBundle';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import {
  createAppointmentReminderRuntime,
  defaultReminderAppointmentLoader,
} from '../../../appointmentReminders/AppointmentReminderContext';
import { OverviewNextVisitCard } from '../../../routes/OverviewNextVisitCard';
import {
  createOverviewVisitSelection,
  OverviewVisitSelectionContext,
} from '../../../routes/overview/overviewVisitSelection';
import { useAppOverviewData } from '../../../routes/useAppOverviewData';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { localData } from '../featureServiceFixtures';
import { createProtectedNextAppointmentSource } from '../conversationNextAppointment';
import { createResearchInputTracker } from '../researchInputTracker';

jest.mock(
  '../../../appointmentReminders/appointmentReminderDefaultLoader',
  () => ({
    defaultReminderAppointmentLoader: jest.fn(),
  }),
);

test('proves the settled displayed appointment without substituting a different row', async () => {
  const connection = openSqliteTestDatabase(':memory:');
  let mounted: Awaited<ReturnType<typeof render>> | undefined;
  let now = Date.parse('2035-06-02T00:00:00Z');
  const clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
  const native = NativeModules.ConversationExecutionModule;
  let generation = '00000000-0000-4000-8000-000000000001';
  NativeModules.ConversationExecutionModule = {
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    encounterProtectedDataGeneration: async () => generation,
  };
  try {
    await prepareBorrowedDatabase(connection.database);
    const records = createRecordRepository(connection.database);
    const repo = createAppointmentRepository(records, connection.database);
    const start = new Date(now).toISOString();
    const record = (id: string, title: string, hours: number) => ({
      id,
      effectiveAt: new Date(now + hours * 3_600_000).toISOString(),
      endsAt: new Date(now + (hours + 0.5) * 3_600_000).toISOString(),
      recordedAt: start,
      ingestedAt: start,
      provenance: { origin: 'user_reported' as const, sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' as const },
      status: 'scheduled' as const,
      clinicLabel: title,
      calendarEventIdentifier: 'synthetic-calendar-' + id,
      calendarEventSnapshot: {
        title,
        timeZoneIdentifier: 'Asia/Seoul',
        isAllDay: false,
        occurrenceDate: null,
        isDetached: false,
        recurrenceRules: [],
      },
    });
    await records.put(
      'appointment',
      record('fixture-next-a', 'Visible synthetic A', 1),
    );
    await records.put(
      'appointment',
      record('fixture-next-b', 'Eligible synthetic B', 4),
    );
    const list = jest.fn(() => repo.list());
    jest
      .mocked(defaultReminderAppointmentLoader)
      .mockResolvedValue({ ...repo, list });
    const runtime = createAppointmentReminderRuntime(
      defaultReminderAppointmentLoader,
    );
    let refresh: (() => Promise<void>) | undefined;
    const noRecordings = async () => [];
    const selection = createOverviewVisitSelection();
    function Mounted() {
      const overview = useAppOverviewData(
        runtime.load,
        noRecordings,
        true,
        false,
        false,
      );
      refresh = overview.refreshAppointments;
      return (
        <OverviewNextVisitCard
          appointment={overview.nextAppointment}
          appointmentState={overview.appointmentState}
          onOpenSchedule={jest.fn()}
        />
      );
    }
    mounted = await render(
      <OverviewVisitSelectionContext.Provider value={selection}>
        <Mounted />
      </OverviewVisitSelectionContext.Provider>,
    );
    expect(await screen.findByText('Visible synthetic A')).toBeVisible();
    const registry = new LocalEvidenceReferenceRegistry();
    const signal = new AbortController().signal;
    const source = {
      ...createProtectedNextAppointmentSource(() => true),
      list: jest.fn(() => repo.list()),
    };
    async function search(displayed = selection.capture(), include = true) {
      const tool = createConversationToolBundle({
        data: {
          ...localData([]).data,
          ...createLocalEvidenceData(connection.database),
          repository: createLocalHealthEvidenceRepository(connection.database),
          nextAppointmentSource: source,
        },
        registry,
        observer: {
          inputOrigin: 'composer',
          ...(include ? { overviewVisitSelection: displayed } : {}),
        },
        researchInputs: createResearchInputTracker(registry),
        publicSearchSucceeded: false,
        preparationOwner: { operationRunId: 'synthetic-turn', signal },
      }).tools.find(candidate => candidate.id === 'local-personal-records');
      if (!tool) throw Error('Expected the existing personal-record tool');
      const result = await tool.search({
        operationRunId: 'synthetic-turn',
        operationKey: 'display-parity',
        input: {
          view: 'next_appointment',
          query: 'Read the visible next appointment',
        },
        allowedScope: { sourceKinds: ['personal_record'] },
        signal,
        resultLimit: 1,
        maxPayloadBytes: 4096,
      });
      if ('status' in result)
        throw Error('Expected a present synthetic result');
      return result;
    }
    const exact = await search();
    expect(exact.items.map(item => item.content)).toEqual([
      expect.stringContaining('Visible synthetic A'),
    ]);
    let rejectDisplay!: (error: Error) => void;
    list.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectDisplay = reject;
        }),
    );
    let displayRefresh!: Promise<void>;
    await act(async () => {
      displayRefresh = refresh!();
    });
    expect(screen.getByTestId('overview-appointment-loading')).toBeVisible();
    expect(screen.getByText('Visible synthetic A')).toBeVisible();
    const retainedLoading = await search();
    expect(retainedLoading.items[0]?.content).toContain('Visible synthetic A');
    await act(async () => {
      rejectDisplay(new Error('Synthetic route-only read failure'));
      await displayRefresh;
    });
    expect(screen.getByRole('alert')).toBeVisible();
    const retainedFailed = await search();
    expect(retainedFailed.items[0]?.content).toContain('Visible synthetic A');
    const commitRefresh = () => act(async () => refresh?.());
    function holdToolRead() {
      let entered!: () => void;
      const started = new Promise<void>(resolve => {
        entered = resolve;
      });
      let release!: () => void;
      const resume = new Promise<void>(resolve => {
        release = resolve;
      });
      source.list.mockImplementationOnce(async () => {
        entered();
        await resume;
        return repo.list();
      });
      const pending = search();
      return { started, release, pending };
    }
    // A successful refresh reads new objects, but the visible row is unchanged.
    const refreshed = holdToolRead();
    await refreshed.started;
    await commitRefresh();
    expect(screen.getByText('Visible synthetic A')).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
    refreshed.release();
    const unchanged = await refreshed.pending;
    expect(unchanged.items[0]?.content).toContain('Visible synthetic A');
    const revoked = holdToolRead();
    await revoked.started;
    generation = '00000000-0000-4000-8000-000000000002';
    revoked.release();
    expect((await revoked.pending).items).toEqual([]);
    const old = selection.capture();
    const replaced = holdToolRead();
    await replaced.started;
    now += 2 * 3_600_000;
    const diverged = await search();
    expect(diverged.items).toEqual([]);
    expect(diverged.coverage[0]?.gaps).toEqual([
      'next_appointment_unavailable',
    ]);
    expect(screen.getByText('Visible synthetic A')).toBeVisible();
    await commitRefresh();
    expect(screen.getByText('Eligible synthetic B')).toBeVisible();
    const changed = await search();
    expect(changed.items[0]?.content).toContain('Eligible synthetic B');
    now -= 2 * 3_600_000;
    await commitRefresh();
    expect(screen.getByText('Visible synthetic A')).toBeVisible();
    replaced.release();
    const retired = await replaced.pending;
    expect(retired.items).toEqual([]);
    expect(retired.coverage[0]?.gaps).toEqual(['next_appointment_unavailable']);
    expect(old?.current()).toBe(false);
    await mounted.rerender(
      <OverviewVisitSelectionContext.Provider value={selection}>
        {null}
      </OverviewVisitSelectionContext.Provider>,
    );
    expect(selection.capture()).toBeNull();
    const missing = await search();
    expect(missing.items).toEqual([]);
    expect(missing.coverage[0]?.gaps).toEqual(['next_appointment_unavailable']);
    now += 2 * 3_600_000;
    const legacy = await search(null, false);
    expect(legacy.items[0]?.content).toContain('Eligible synthetic B');
  } finally {
    await mounted?.unmount();
    NativeModules.ConversationExecutionModule = native;
    clock.mockRestore();
    connection.close();
  }
});
