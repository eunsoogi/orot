import { useContext } from 'react';
import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { StartupVisitPreviewReceipt } from '../../appEntry/StartupOverviewViewReceipts';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  AppState,
  Text,
  View as MockView,
  type AppStateStatus,
} from 'react-native';
import {
  AppointmentReminderProvider,
  createAppointmentReminderRuntime,
} from '../../appointmentReminders/AppointmentReminderContext';
import {
  OverviewOwnedArtifacts,
  OverviewVisitArtifactBoundary,
} from './OverviewOwnedArtifacts';
import { createAppointmentRepository } from '@orot/storage';
import { notifyReviewedQuestionCommit } from '../../agent/visitQuestions/reviewedQuestionCommits';
import { visitHealthFixture } from '../../agent/visitQuestions/testing/healthContextFixture';
import { now } from '../../agent/visitQuestions/testing/persistenceFixtures';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { loadSavedVisitQuestionState } from '../../aiFeatures/integration/savedVisitQuestions';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { createAiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { consent } from '../../aiFeatures/integration/featureServiceFixtures';

jest.mock(
  '../../appointmentReminders/AppointmentPreparationSnapshotSurface',
  () => ({
    hasAppointmentPreparationSnapshotSurface: true,
    AppointmentPreparationSnapshotSurface: (
      props: React.ComponentProps<typeof MockView>,
    ) => <MockView {...props} />,
  }),
);
jest.mock('../../ragConversation/conversationExecutionNative');

test.each([
  'tab round trip',
  'unbound app return',
  'bound app return',
  'bound app return with protection loss before readiness',
] as const)(
  'a settled saved visit stays mounted without re-reading on %s',
  async transition => {
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    jest.useFakeTimers({ now: new Date(now) });
    const f = await visitHealthFixture();
    const app = new Set<(state: AppStateStatus) => void>();
    const appEvents = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_, fn) => {
        app.add(fn);
        return { remove: () => app.delete(fn) };
      });
    const native = new Set<
      Parameters<
        NonNullable<ReturnType<typeof conversationExecutionNative>>['subscribe']
      >[0]
    >();
    let authorized = true;
    const scene = installOverviewNativeSceneFixture();
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      currentPhase: () =>
        AppState.currentState === 'active' ? 'active' : 'background',
      protectedDataAvailable: async () => authorized,
      begin: async () => true,
      isActive: async () => true,
      end: jest.fn(),
      subscribe(cb) {
        native.add(cb);
        return () => {
          native.delete(cb);
        };
      },
    });
    const runtime = createAppointmentReminderRuntime(async () =>
      createAppointmentRepository(f.records, f.database),
    );
    const appointment = f.prepared.appointment;
    const reads = jest.fn((appointmentId: string) =>
      loadSavedVisitQuestionState({
        appointmentId,
        records: f.records,
        sourceReader: createLocalHealthEvidenceRepository(f.database),
        readHealthContext: f.read,
        registry: new LocalEvidenceReferenceRegistry(),
      }),
    );
    const services = createAiFeatureServices(consent, {});
    let selected = true;
    const routeListeners = new Set<() => void>();
    const ownership = {
      isCurrent: () => selected,
      subscribe(listener: () => void) {
        routeListeners.add(listener);
        return () => {
          routeListeners.delete(listener);
        };
      },
    };
    const current = () => selected;
    const retainedPresentation = () => true;
    function StartupReceipt() {
      return (
        <Text testID="synthetic-startup-visit-receipt">
          {useContext(StartupVisitPreviewReceipt) ?? 'pending'}
        </Text>
      );
    }
    function Mounted({ selectedTab }: { selectedTab: boolean }) {
      return (
        <AppointmentReminderProvider runtime={runtime}>
          <OverviewOwnedArtifacts
            isCurrent={current}
            retainedPresentation={retainedPresentation}
            ownership={ownership}
            services={services}
            onOpenSource={jest.fn()}
            prepare={undefined}
          >
            <Text>{selectedTab ? 'Overview' : 'Records'}</Text>
            <OverviewVisitArtifactBoundary
              appointment={{ ...appointment }}
              appointmentState="ready"
              loadSaved={reads}
              render={visit => (
                <>
                  <StartupReceipt />
                  {visit}
                </>
              )}
            />
          </OverviewOwnedArtifacts>
        </AppointmentReminderProvider>
      );
    }
    let view: Awaited<ReturnType<typeof render>> | undefined;
    try {
      await f.save();
      view = await render(<Mounted selectedTab />);
      const original = await screen.findByText(f.question.questionText);
      const shellId = 'overview-artifact-visit-questions';
      const shell = screen.getByTestId(shellId);
      const bound = transition.startsWith('bound app return');
      if (bound) await fireEvent(original, 'bound', 1);
      const expectPendingBody = () => {
        // An armed native surface can retain painted content, but a normal
        // accessibility query must not expose it until foreground reproof.
        expect(screen.queryByText(f.question.questionText)).toBeNull();
        expect(
          screen.queryByText(f.question.questionText, {
            includeHiddenElements: true,
          }),
        ).toBe(bound ? original : null);
      };
      expect(reads).toHaveBeenCalledTimes(1);
      expect(
        screen.getByTestId('synthetic-startup-visit-receipt'),
      ).toHaveTextContent('ready');
      if (transition === 'tab round trip') {
        await act(async () => {
          selected = false;
          for (const listener of [...routeListeners]) listener();
        });
        await view.rerender(<Mounted selectedTab={false} />);
        await act(async () => {
          selected = true;
          for (const listener of [...routeListeners]) listener();
        });
        await view.rerender(<Mounted selectedTab />);
      } else {
        await act(async () => {
          scene.status('pending');
          AppState.currentState = 'background';
          for (const notify of [...app]) notify('background');
          for (const notify of [...native]) notify({ kind: 'phase' });
        });
        expectPendingBody();
        expect(
          screen.getByTestId(shellId, { includeHiddenElements: true }),
        ).toBe(shell);
        expect(reads).toHaveBeenCalledTimes(1);
        await act(async () => {
          AppState.currentState = 'active';
          for (const notify of [...app]) notify('active');
          for (const notify of [...native]) notify({ kind: 'foreground' });
        });
        // Inspect the handoff before UIKit's ready receipt. This assertion also
        // searches hidden elements, so a missing question is not just AX hiding.
        expect(
          screen.getByTestId(shellId, { includeHiddenElements: true }),
        ).toBe(shell);
        expectPendingBody();
        expect(reads).toHaveBeenCalledTimes(1);
        if (
          transition ===
          'bound app return with protection loss before readiness'
        ) {
          authorized = false;
          await act(async () => {
            scene.lock();
            for (const notify of [...native])
              notify({ kind: 'protectedData', available: false });
          });
          await act(async () => scene.status('ready'));
          // A later readiness callback cannot revive the revoked body, even hidden.
          expect(
            screen.queryByText(f.question.questionText, {
              includeHiddenElements: true,
            }),
          ).toBeNull();
          expect(
            screen.getByTestId('synthetic-startup-visit-receipt'),
          ).not.toHaveTextContent('ready');
          expect(reads).toHaveBeenCalledTimes(1);
          return;
        }
        await act(async () => scene.status('ready'));
      }
      await screen.findByText(f.question.questionText);
      expect(reads).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId(shellId)).toBe(shell);
      const returned = screen.getByText(f.question.questionText);
      if (transition === 'unbound app return')
        expect(returned).not.toBe(original);
      else expect(returned).toBe(original);
      expect(
        screen.getByTestId('synthetic-startup-visit-receipt'),
      ).toHaveTextContent('ready');
      await act(async () => {
        for (const notify of [...native])
          notify({ kind: 'protectedData', available: true });
      });
      expect(reads).toHaveBeenCalledTimes(1);
      authorized = false;
      await act(async () => {
        scene.lock();
        for (const notify of [...native])
          notify({ kind: 'protectedData', available: false });
      });
      expect(
        screen.queryByText(f.question.questionText, {
          includeHiddenElements: true,
        }),
      ).toBeNull();
      expect(
        screen.getByTestId('synthetic-startup-visit-receipt'),
      ).toHaveTextContent('unavailable');
      authorized = true;
      await act(async () => {
        for (const notify of [...native])
          notify({ kind: 'protectedData', available: true });
      });
      expect(await screen.findByText(f.question.questionText)).toBeVisible();
      expect(reads).toHaveBeenCalledTimes(2);
      await act(async () => notifyReviewedQuestionCommit('another-visit'));
      expect(reads).toHaveBeenCalledTimes(2);
      const changed = '합성 질문을 저장한 뒤 어떻게 확인할까요?';
      await act(async () => {
        await f.save({ questions: [{ ...f.question, questionText: changed }] });
      });
      expect(await screen.findByText(changed)).toBeVisible();
      expect(reads).toHaveBeenCalledTimes(3);
    } finally {
      await view?.unmount();
      f.close();
      scene.restore();
      appEvents.mockRestore();
      AppState.currentState = previous;
      jest.useRealTimers();
    }
  },
);
