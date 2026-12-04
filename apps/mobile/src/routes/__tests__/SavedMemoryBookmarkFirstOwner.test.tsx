import { recentTestExecution } from '../testSupport/recentRecordsRouteTestSupport';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { renderRecordsRouteTest as renderRoute } from '../testSupport/renderRecordsRouteTest';
import { loadUnifiedLocalMemories } from '../../memory/unifiedSavedMemories';
jest.mock('../../memory/unifiedSavedMemories', () => ({
  ...jest.requireActual('../../memory/unifiedSavedMemories'),
  loadUnifiedLocalMemories: jest.fn(async () => []),
}));
import { act, fireEvent, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
jest.mock('../../memory/resumeStatementMemoryAfterRead', () => ({
  resumeStatementMemoryAfterRead: jest.fn(),
}));
jest.mock('../../generatedReports/readers', () => ({
  openGeneratedReportReader: jest.fn(),
}));
jest.mock('../../medicalDocuments/medicalDocumentDeletion', () => ({
  deleteMedicalDocument: jest.fn(),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

jest.mock('../../generatedReports/recentMaterialReader', () => ({
  loadRecentMaterial: jest.fn(async () => []),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

beforeEach(() => {
  AppState.currentState = 'active';
  jest.mocked(conversationExecutionNative).mockReturnValue(recentTestExecution);
});

import { bindSavedMemoryDatabase } from '../../memory/savedMemoryReturn';
import { openSavedGeneratedReportReferences } from '../../memory/openSavedGeneratedReportReferences';
import { cleanup } from '@testing-library/react-native';
jest.mock('../../memory/openSavedGeneratedReportReferences');

test.each([false, true])(
  'the selected bookmark owns the first original report read: replaced=%s',
  async replaced => {
    const memory = {
      sourceKind: 'saved_generated_report',
      id: 'generated-report:shared',
      artifactId: 'shared',
      reportKind: 'health_summary',
      text: 'Saved health report',
      createdAt: 1000,
    } as const;
    let turn = 0,
      onB = false;
    let release!: () => void, start!: () => void;
    const waiting = new Promise<void>(r => {
        release = r;
      }),
      started = new Promise<void>(r => {
        start = r;
      });
    jest.mocked(loadUnifiedLocalMemories).mockImplementation(async () => {
      if (turn++ > 0) {
        start();
        await waiting;
      }
      const readB = onB;
      const rows = [{ ...memory }];
      bindSavedMemoryDatabase(rows, () => onB === readB);
      return rows;
    });
    const read = jest.fn(async () => ({
      reference: {
        summaryId: memory.artifactId,
        window: {
          fromInclusive: '2026-10-01',
          toExclusive: '2026-10-02',
          timeZone: 'UTC',
        },
      },
      analysis: {
        hypotheses: [
          {
            title: 'Summary',
            summary: onB ? 'Replacement B body' : 'Original A body',
            uncertainty: '',
            missingData: [],
            supportingEvidence: [],
            contraryEvidence: [],
          },
        ],
        incompleteEvidence: true,
      },
    }));
    jest
      .mocked(openSavedGeneratedReportReferences)
      .mockResolvedValue({ readSavedHealthSummaryReference: read } as never);
    try {
      const nav = await renderRoute();
      await fireEvent.press(screen.getByTestId('records-open-memory'));
      await fireEvent.press(
        await screen.findByTestId('saved-memory-entry-' + memory.id),
      );
      expect(nav.getSnapshot().currentRoute.name).not.toBe('manual-history');
      await started;
      onB = replaced;
      await act(async () => release());
      if (replaced) {
        expect({
          wrongBody: !!screen.queryByText('Replacement B body'),
          originalReads: read.mock.calls.length,
        }).toEqual({ wrongBody: false, originalReads: 0 });
      } else expect(await screen.findByText('Original A body')).toBeVisible();
    } finally {
      release();
      await cleanup();
      jest.restoreAllMocks();
    }
  },
);
