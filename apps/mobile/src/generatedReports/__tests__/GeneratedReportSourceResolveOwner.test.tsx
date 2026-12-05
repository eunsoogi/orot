import { act, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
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

// A report owner replaced while the source screen waits for its reader
// refuses before any citation lookup in the replacement reader.
test.each([false, true])(
  'retired report owner does not resolve a replacement source, standalone=%s',
  async standalone => {
    AppState.currentState = 'active';
    installReportAppState();
    jest
      .mocked(conversationExecutionNative)
      .mockReturnValue(reportNativeWitness().adapter);
    let current = true,
      release!: () => void,
      start!: () => void;
    const gate = new Promise<void>(r => {
        release = r;
      }),
      entered = new Promise<void>(r => {
        start = r;
      });
    const resolve = jest.fn(async () => null);
    jest.mocked(openGeneratedReportReader).mockImplementation(async () => {
      start();
      await gate;
      return {
        archivedSources: { resolve },
        standaloneSummarySources: resolve,
      } as never;
    });
    const selection = {
      target: standalone
        ? {
            turnId: 'summary',
            createdAt: '2030-01-01',
            standaloneSummaryRevision: 'r',
          }
        : {
            sessionId: 'session',
            sessionVersion: 0,
            turnId: 'turn',
            createdAt: '2030-01-01',
          },
      ordinal: 0,
    };
    bindCatalogRowOwner(selection, () => current);
    await render(
      <GeneratedReportSourceDestination
        active
        routeKey="citation"
        selection={selection}
        onBack={jest.fn()}
      />,
    );
    await entered;
    current = false;
    await act(async () => release());
    expect(
      await screen.findByTestId('generated-report-source-unavailable'),
    ).toBeVisible();
    expect(resolve).not.toHaveBeenCalled();
  },
);
