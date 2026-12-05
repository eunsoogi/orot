import { act, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { evidenceVisualRecords } from '../../../e2e/evidenceVisualFixtures';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  installReportAppState,
  reportNativeWitness,
} from '../../routes/testSupport/generatedReportPublicSourceFixture';
import { GeneratedReportSourceDestination } from '../GeneratedReportSourceDestination';
import { bindCatalogRowOwner } from '../catalogRowOwner';
import { openGeneratedReportReader } from '../readers';

jest.mock('../readers', () => ({ openGeneratedReportReader: jest.fn() }));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

const phase = AppState.currentState;
afterEach(() => {
  AppState.currentState = phase;
  jest.restoreAllMocks();
});

const owner = {
  sessionId: 'session',
  sessionVersion: 0,
  requestId: 'request',
  operationRunId: 'run',
  archiveCitation: { ordinal: 0, createdAt: '2030-01-01T00:00:00.000Z' },
};
const reference = {
  sourceKind: 'personal_record',
  sourceId: 'record',
  sourceRevision: '1',
  evidenceId: 'evidence',
  evidenceRevision: '1',
  locator: { kind: 'local-evidence', token: '1' },
  effectiveTime: '2030-01-01T00:00:00.000Z',
  reviewState: 'reviewed',
};

// The citation source is opened from a report bound to database A. The
// source screen's own reader belongs to whichever database is current, so a
// replacement before the source resolves must not show B's same-ID source.
test.each([false, true])(
  'binds a citation source to its report owner, replaced=%s',
  async replaced => {
    AppState.currentState = 'active';
    installReportAppState();
    const witness = reportNativeWitness();
    jest.mocked(conversationExecutionNative).mockReturnValue(witness.adapter);
    let reportCurrent = true;
    let release!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    const resolve = jest.fn(async () => {
      await gate;
      return { kind: 'detail', owner, reference };
    });
    const read = jest.fn().mockResolvedValue({
      status: 'available',
      document: {
        sourceKind: 'personal_record',
        records: [evidenceVisualRecords.measurement],
      },
      retainedSourceCurrent: () => true,
    });
    jest.mocked(openGeneratedReportReader).mockResolvedValue({
      list: jest.fn(),
      read: jest.fn(),
      readBookmarkedDiseasePossibilities: jest.fn(),
      catalogOwnerCurrent: () => true,
      archivedSources: { resolve, read },
    } as never);
    const selection = {
      target: {
        sessionId: 'session',
        sessionVersion: 0,
        turnId: 'turn',
        createdAt: '2030-01-01T00:00:00.000Z',
      },
      ordinal: 0,
    };
    bindCatalogRowOwner(selection, () => reportCurrent);
    await render(
      <GeneratedReportSourceDestination
        active
        routeKey="citation"
        onBack={jest.fn()}
        selection={selection}
      />,
    );
    if (replaced) reportCurrent = false;
    await act(async () => release());
    if (replaced) {
      expect(
        await screen.findByTestId('generated-report-source-unavailable'),
      ).toBeVisible();
      expect(screen.queryByText('70.5 kg')).toBeNull();
      expect(read).not.toHaveBeenCalled();
    } else {
      expect(await screen.findByText('70.5 kg')).toBeVisible();
    }
  },
);
