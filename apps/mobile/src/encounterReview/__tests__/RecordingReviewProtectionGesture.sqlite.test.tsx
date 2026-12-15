import '../testSupport/mockRecordingReviewPorts';
import '../testSupport/mockLongRecordingSelection';
import '../../../test-support/mocks/localAndMemoryStorage';
import '../../../test-support/mocks/navigationLeaveRegistration';
import '../testSupport/mockSelectedProvider';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/focusedNavigator';
import { AppState } from 'react-native';
import { installReportAppState } from '../../routes/testSupport/generatedReportPublicSourceFixture';
import { startStockSavedRecordingAnalysis } from '../testSupport/startStockSavedRecordingAnalysis';
import { reviewCopy } from '../strings';
import { t } from '../../i18n';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { RecordingReviewRoute } from '../../routes/RecordingReviewRoute';
import { harness, fixture } from '../testSupport/longReviewHarness';
import { encounterReviewService } from '../service';

test.each(['current', 'retired'] as const)(
  'stock saved recording admits the first Save gesture only for its current Apple protection receipt: %s',
  async protection => {
    const f = await harness(9, 'local');
    const decide = jest.spyOn(encounterReviewService, 'decide');
    const view = await render(<RecordingReviewRoute />);
    try {
      await startStockSavedRecordingAnalysis();
      const candidateId = 'encounter-text-candidate-0';
      const approved = 'Synthetic revised follow-up plan';
      await fireEvent.changeText(
        await screen.findByTestId(candidateId),
        approved,
      );
      expect(screen.getByTestId(candidateId)).toHaveProp('value', approved);
      const save = screen.getByTestId('encounter-save');
      expect(save).toBeEnabled();
      expect(await fixture.rows()).toEqual([]);

      // Change only the native generation. The displayed candidate is still
      // present because no JavaScript retirement event has been delivered.
      if (protection === 'retired')
        f.setProtectionGeneration('2686cef9-2adf-48e6-b055-c2a1777ba952');
      expect(screen.getByTestId(candidateId)).toHaveProp('value', approved);
      await fireEvent.press(save);

      if (protection === 'retired') {
        expect(
          await screen.findByText(t('encounterReview.approvalExpired')),
        ).toBeVisible();
        expect(screen.getByTestId(candidateId)).toHaveProp('value', approved);
        expect(screen.queryByTestId('encounter-save')).toBeNull();
        expect(decide).not.toHaveBeenCalled();
        expect(screen.queryByText(reviewCopy.saved)).toBeNull();
        expect(await fixture.rows()).toEqual([]);
      } else {
        expect(await screen.findByText(reviewCopy.saved)).toBeVisible();
        expect(screen.queryByTestId(candidateId)).toBeNull();
        expect(decide).toHaveBeenCalledTimes(1);
        expect(await fixture.rows()).toMatchObject([
          { value: { kind: 'text', text: approved } },
        ]);
      }
      expect(f.calls()).toBe(2);
    } finally {
      await view.unmount();
      f.controller.dispose();
    }
  },
);

test.each(['background', 'missed protection change'] as const)(
  'the mounted recording keeps an edited Apple review without using the receipt on return: %s',
  async interruption => {
    const previousPhase = AppState.currentState;
    AppState.currentState = 'active';
    const move = installReportAppState();
    const f = await harness(9, 'local');
    const decide = jest.spyOn(encounterReviewService, 'decide');
    const restore = jest.spyOn(encounterReviewService, 'restore');
    const view = await render(<RecordingReviewRoute />);
    try {
      await startStockSavedRecordingAnalysis();
      const candidateId = 'encounter-text-candidate-0';
      expect(await screen.findByTestId(candidateId)).toBeVisible();
      expect(screen.getByTestId('encounter-save')).toBeEnabled();
      const restoreCalls = restore.mock.calls.length;

      const field = screen.getByTestId(candidateId);
      await fireEvent.changeText(field, 'Synthetic pending text');
      const save = screen.getByTestId('encounter-save');
      for (const phase of [
        'inactive',
        'active',
        'inactive',
        'background',
        'active',
      ] as const) {
        if (
          phase === 'background' &&
          interruption === 'missed protection change'
        )
          f.setProtectionGeneration('2686cef9-2adf-48e6-b055-c2a1777ba952');
        await move(phase);
        expect(screen.getByTestId(candidateId)).toBe(field);
        expect(field).toHaveProp('value', 'Synthetic pending text');
        expect(screen.getByTestId('encounter-save')).toBe(save);
        expect(save).toBeEnabled();
        expect(screen.getByTestId('encounter-status')).toHaveTextContent(
          reviewCopy.pending,
        );
      }
      expect(restore).toHaveBeenCalledTimes(restoreCalls);
      expect(decide).not.toHaveBeenCalled();
      expect(await fixture.rows()).toEqual([]);
      expect(f.calls()).toBe(2);
    } finally {
      await view.unmount();
      f.controller.dispose();
      AppState.currentState = previousPhase;
      jest.restoreAllMocks();
    }
  },
);
