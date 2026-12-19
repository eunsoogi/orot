import '../../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import type { ComponentProps } from 'react';
import type { EvidenceReference } from '@orot/agent-runtime';
import {
  firstShortModal,
  modalWindowSensorID,
  tallModalPresenter,
} from '../../../layout/testSupport/firstShortModalGeometryFixture';
import * as nativeBounds from '../../../layout/measureModalScrollCloseFrames';
import { NavigationGeometryProvider } from '../../../navigation/NavigationGeometryProvider';
import { PersonalSourceDetail } from '../PersonalSourceDetail';
import type { EvidenceSourceReadResult } from '../evidenceRegistry';

const time = '2026-01-02T08:00:00.000Z';
const reference: EvidenceReference = {
  sourceKind: 'personal_record',
  sourceId: 'sterile-body-observation',
  sourceRevision: 'r1',
  evidenceId: 'sterile-registered-source',
  evidenceRevision: 'r1',
  effectiveTime: time,
  reviewState: 'reviewed',
  locator: { kind: 'local-evidence', token: 'sterile-source' },
};
const sterileResult: EvidenceSourceReadResult = {
  status: 'available',
  document: {
    sourceKind: 'personal_record',
    records: [
      {
        kind: 'health_observation',
        record: {
          id: 'sterile-observation',
          effectiveAt: time,
          recordedAt: time,
          ingestedAt: time,
          provenance: { origin: 'user_reported', sourceRecordIds: [] },
          reviewState: { status: 'unreviewed' },
          observationKind: 'measurement',
          concept: 'weight',
          value: { kind: 'quantity', amount: 67.5, unit: 'kg' },
        },
      },
    ],
  },
};

const sheetID = 'conversation-personal-source-sheet';
const closeID = 'conversation-personal-source-close';
const escapeID = 'conversation-personal-source-close-escape';
const bounds = {
  rootSize: { width: 880, height: 760 },
  leading: { x: 20, y: 34, width: 840, height: 32 },
  clip: { x: 20, y: 82, width: 840, height: 620 },
  content: { x: 20, y: 82, width: 840, height: 98 },
};
const layout = {
  nativeEvent: { layout: { x: 0, y: 0, width: 840, height: 32 } },
};
type Input = ComponentProps<typeof PersonalSourceDetail>;

it.each(['verified', 'revoked'] as const)(
  'retains a safe current Close from pending to owned evidence (%s)',
  async ending => {
    const side = ending === 'verified' ? 'left' : 'right';
    let releaseMeasurement: () => void = () => {};
    const inline = jest
      .spyOn(nativeBounds, 'measureModalInlineCloseFrames')
      .mockImplementation((root, host, heading, publish) => {
        expect(root).toBeTruthy();
        expect(host).toBeTruthy();
        expect(heading).toBeTruthy();
        publish({ ...bounds, clip: bounds.content });
      });
    const scroll = jest
      .spyOn(nativeBounds, 'measureModalScrollCloseFrames')
      .mockImplementation((root, host, publish, heading) => {
        expect(root).toBeTruthy();
        expect(host).toBeTruthy();
        expect(heading).toBeTruthy();
        releaseMeasurement = () => publish(bounds);
      });
    const oldState = AppState.currentState;
    AppState.currentState = 'active';
    const controller = new AbortController();
    try {
      let admit!: (value: EvidenceReference) => void;
      const admission = jest.fn(
        () =>
          new Promise<EvidenceReference>(resolve => {
            admit = resolve;
          }),
      );
      let finishRead!: (value: EvidenceSourceReadResult) => void;
      const read = jest.fn(
        (_ref: EvidenceReference, _signal: AbortSignal) =>
          new Promise<EvidenceSourceReadResult>(resolve => {
            finishRead = resolve;
          }),
      );
      const dismiss = jest.fn(() => controller.abort());
      const key = 'source-origin';
      const navigation: Input['navigation'] = {
        route: { key, name: 'entry' },
        onBack: async () => true,
        onHome: async () => true,
        push: () => null,
        replace: () => null,
        registerLeaveState: () => () => {},
      };
      const input: Input = {
        navigation,
        onBack: jest.fn(),
        onNavigationStateChange: () => {},
        services: { readSource: read },
        shared: {
          summarySelection: null,
          summaryReturnRouteKey: null,
          sourceReference: null,
          sourceReturnRoute: 'entry',
          sourceReturnRouteKey: null,
          providerReturnRoute: 'entry',
          providerReturnRouteKey: null,
          selectedAiRevision: 0,
          articleOpenError: false,
          pendingPersonalSource: {
            routeKey: key,
            instance: 1,
            dismiss,
            lease: {
              signal: controller.signal,
              current: () => !controller.signal.aborted,
              admit: admission,
              retire: () => controller.abort(),
            },
          },
        },
        sourceDetailOpen: false,
        sourceReference: null,
      };
      const tree = (visible: boolean) => (
        <NavigationGeometryProvider>
          {visible && <PersonalSourceDetail {...input} />}
        </NavigationGeometryProvider>
      );
      const view = await render(tree(false));
      await fireEvent(
        screen.getByTestId(modalWindowSensorID, {
          includeHiddenElements: true,
        }),
        'geometryChange',
        { nativeEvent: tallModalPresenter(side) },
      );
      await view.rerender(tree(true));
      const sheet = await screen.findByTestId(sheetID);
      expect(sheet).toHaveProp('presentationStyle', 'overFullScreen');
      expect(sheet).toHaveProp('allowSwipeDismissal', false);
      const sensor = within(sheet).getByTestId(modalWindowSensorID, {
        includeHiddenElements: true,
      });
      const pending = screen.getByTestId('ai-feature-source-detail');
      await fireEvent(sensor, 'geometryChange', {
        nativeEvent: firstShortModal(side),
      });
      expect(screen.getByTestId(escapeID)).toHaveStyle({ bottom: 430 });
      const oldClose = screen.getByTestId(closeID);
      expect(oldClose).toBeEnabled();
      const stale = oldClose.props.onPress;
      expect(typeof stale).toBe('function');
      expect(read).not.toHaveBeenCalled();

      await fireEvent(pending, 'layout', layout);
      await waitFor(() => expect(admission).toHaveBeenCalledTimes(1));
      await act(async () => admit(reference));
      expect(
        screen.getByTestId('ai-feature-source-content-start'),
      ).toBeTruthy();
      expect(screen.queryByTestId(closeID)).toBeNull();
      await act(async () => stale());
      expect(dismiss).not.toHaveBeenCalled();
      await fireEvent(
        screen.getByTestId('ai-feature-source-content-start'),
        'layout',
        layout,
      );
      await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
      expect(read.mock.calls[0]![0]).toBe(reference);
      if (ending === 'revoked') await act(async () => controller.abort());
      await act(async () => finishRead(sterileResult));
      if (ending === 'verified') {
        expect(await screen.findByText('67.5 kg')).toBeVisible();
        expect(screen.getAllByTestId('ai-feature-source-detail')).toHaveLength(
          1,
        );
        expect(screen.queryByTestId('ai-feature-source-back')).toBeNull();
        expect(screen.queryByTestId(closeID)).toBeNull();
      } else {
        expect(read.mock.calls[0]![1].aborted).toBe(true);
        expect(screen.queryByText('67.5 kg')).toBeNull();
        expect(
          screen.getByTestId('ai-feature-source-unavailable'),
        ).toBeVisible();
      }
      await act(async () => releaseMeasurement());
      expect(screen.getAllByTestId(closeID)).toHaveLength(1);
      if (ending === 'verified') {
        // Between the safe top and this keyboard, the body alone would
        // leave a false slot over the actual Personal heading.
        await fireEvent(sensor, 'geometryChange', {
          nativeEvent: firstShortModal(side, 98),
        });
        await act(async () => releaseMeasurement());
        expect(screen.queryByTestId(closeID)).toBeNull();
        expect(screen.getByTestId('ai-feature-source-heading')).toBeVisible();
        await fireEvent(sensor, 'geometryChange', {
          nativeEvent: firstShortModal(side),
        });
        await act(async () => releaseMeasurement());
        expect(screen.getAllByTestId(closeID)).toHaveLength(1);
      }
      expect(inline).toHaveBeenCalled();
      expect(scroll).toHaveBeenCalled();
      await fireEvent.press(screen.getByTestId(closeID));
      expect(dismiss).toHaveBeenCalledTimes(1);
      expect(input.onBack).not.toHaveBeenCalled();
      expect(read).toHaveBeenCalledTimes(1);
    } finally {
      controller.abort();
      inline.mockRestore();
      scroll.mockRestore();
      AppState.currentState = oldState;
    }
  },
);
