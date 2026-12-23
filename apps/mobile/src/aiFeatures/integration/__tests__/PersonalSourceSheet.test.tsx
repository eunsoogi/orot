import '../../../../test-support/mocks/safeArea';
import {
  captureDisplayTransitions,
  exerciseDisplayTransitions,
} from '../../../../test-support/displayTransitions';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { AccessibilityInfo, AppState, Dimensions } from 'react-native';
import type { EvidenceReference } from '@orot/agent-runtime';
import { ConversationToolEventSources as MockToolSources } from '../../../ragConversation/ConversationToolEventSources';
import {
  personalSourceCaptures,
  type ResolveConversationToolSource,
} from '../../../ragConversation/personalToolSourceRoute';
import { conversationToolEventFixtures as mockEvents } from '../../../ragConversation/testSupport/conversationToolEventFixtures';
import type { EvidenceSourceReadResult } from '../evidenceRegistry';
import type { AiFeatureFlowScreenProps } from '../AiFeatureFlowScreenTypes';
import { holdPersonalSourceAdmission } from '../testSupport/holdPersonalSourceAdmission';
import { AiFeatureRoute } from '../AiFeatureRoute';
import { t } from '../../../i18n';
import { navigationText } from '../../../i18n/navigation';
jest.mock('../featureServices', () => ({
  createAiFeatureServices: () => mockServices,
}));
jest.mock('../AiFeatureFlowScreen', () => ({
  AiFeatureFlowScreen: (props: AiFeatureFlowScreenProps) => (
    <MockToolSources
      event={mockEvents[0]!}
      sessionId="synthetic-session"
      durableMessageId="synthetic-message"
      resolveToolSource={mockResolve}
      allowSourceActions={props.isEntryCurrent?.() ?? true}
      onOpenSource={props.onOpenSource}
      onLinkError={jest.fn()}
    />
  ),
}));
const mockResolve = jest.fn<
  ReturnType<ResolveConversationToolSource>,
  Parameters<ResolveConversationToolSource>
>();
const mockServices = {
  conversationSessionOptions: () => undefined,
  readSource: jest.fn<
    Promise<EvidenceSourceReadResult>,
    [EvidenceReference, AbortSignal]
  >(),
};
const reference = {
  ...mockEvents[0]!.sources[0],
  locator: { kind: 'local-evidence', token: 'synthetic' },
  effectiveTime: '2026-01-01T00:00:00.000Z',
  reviewState: 'reviewed',
} satisfies EvidenceReference;
const available: EvidenceSourceReadResult = {
  status: 'available',
  document: {
    sourceKind: 'personal_record',
    records: [
      {
        kind: 'source_record',
        record: {
          id: 'private-opaque-id',
          sourceKind: 'device_export',
          title: 'Synthetic selected source',
          effectiveAt: reference.effectiveTime,
          recordedAt: reference.effectiveTime,
          ingestedAt: reference.effectiveTime,
          provenance: { origin: 'imported', sourceRecordIds: [] },
          reviewState: { status: 'unreviewed' },
        },
      },
    ],
  },
};
const beforeWindow = Dimensions.get('window');
const beforeScreen = Dimensions.get('screen');
const beforePhase = AppState.currentState;
beforeEach(() => {
  jest.clearAllMocks();
  AppState.currentState = 'active';
  jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(false);
});
afterEach(() => {
  personalSourceCaptures.delete(mockResolve);
  AppState.currentState = beforePhase;
  Dimensions.set({ window: beforeWindow, screen: beforeScreen });
  jest.restoreAllMocks();
});
const chip = () =>
  screen.getByRole('button', {
    name: `${t('ragConversation.tool.openSource')} ${t('ragConversation.tool.sourceKind.personalRecord')}`,
  });
const sheetId = 'conversation-personal-source-sheet';

test.each([320, 852])(
  'personal source uses native sheet at width %i and renders only verified detail',
  async width => {
    const app = captureDisplayTransitions();
    const dimensions = { ...beforeWindow, width, height: 700 };
    Dimensions.set({ window: dimensions, screen: dimensions });
    const f = holdPersonalSourceAdmission(mockResolve);
    mockServices.readSource.mockResolvedValue(available);
    await render(
      <AiFeatureRoute
        initialRoute="conversation-follow-up"
        onBack={jest.fn()}
      />,
    );
    await fireEvent.press(chip());
    const sheet = await screen.findByTestId(sheetId);
    expect(
      screen.getAllByTestId(/navigation-route-scene-route-/u, {
        includeHiddenElements: true,
      }),
    ).toHaveLength(2);
    expect(sheet.props).toMatchObject({
      presentationStyle: 'pageSheet',
      animationType: 'slide',
      allowSwipeDismissal: true,
    });
    const close = screen.getByRole('button', {
      name: navigationText.close.accessibilityLabel,
    });
    const overlay = within(sheet).getByTestId('modal-direct-bottom-dock');
    expect(
      within(sheet).queryByTestId('floating-modal-action-overlay'),
    ).toBeNull();
    expect(overlay).toHaveProp('pointerEvents', 'box-none');
    expect(
      within(overlay).getByTestId('conversation-personal-source-close'),
    ).toBe(close);
    expect(close).toHaveProp('symbolName', 'xmark');
    expect(close).toHaveStyle({ width: 44, height: 44 });
    expect(
      within(sheet).queryByTestId('conversation-personal-source-close-surface'),
    ).toBeNull();
    expect(
      screen.queryByTestId('conversation-personal-source-grabber'),
    ).toBeNull();
    expect(screen.getByTestId('ai-feature-source-loading')).toBeVisible();
    expect(screen.queryByText('Synthetic selected source')).toBeNull();
    expect(mockServices.readSource).not.toHaveBeenCalled();
    expect(f.capture).toHaveBeenCalledWith(
      mockEvents[0]!.sources[0],
      expect.objectContaining({ durableMessageId: 'synthetic-message' }),
    );
    const origin = screen.getAllByTestId('ai-feature-screen-content', {
      includeHiddenElements: true,
    });
    expect(
      origin.some(
        view =>
          view.props.accessibilityElementsHidden === true &&
          view.props.pointerEvents === 'none',
      ),
    ).toBe(true);
    await fireEvent(screen.getByTestId('ai-feature-source-detail'), 'layout');
    expect(f.admit).toHaveBeenCalledTimes(1);
    await act(() => f.finish(reference));
    const source = await screen.findByText('Synthetic selected source');
    await exerciseDisplayTransitions(app, () => {
      expect(screen.getByTestId(sheetId)).toBe(sheet);
      expect(screen.getByText('Synthetic selected source')).toBe(source);
      expect(source).toBeVisible();
      expect(f.signal.aborted).toBe(false);
      expect(mockServices.readSource).toHaveBeenCalledTimes(1);
    });
    expect(mockServices.readSource).toHaveBeenCalledWith(
      reference,
      expect.any(AbortSignal),
    );
    expect(mockResolve).not.toHaveBeenCalled();
    expect(screen.queryByText('private-opaque-id')).toBeNull();
    expect(screen.queryByTestId('ai-feature-source-selection')).toBeNull();
    await fireEvent.press(close);
    expect(screen.queryByTestId(sheetId)).toBeNull();
    expect(f.signal.aborted).toBe(true);
    expect(chip()).toBeVisible();
    expect(chip()).toBeEnabled();
  },
);

test.each(['requestClose', 'accessibilityEscape'] as const)(
  '%s retires held personal admission, and its late result never reads or paints',
  async event => {
    const f = holdPersonalSourceAdmission(mockResolve);
    await render(
      <AiFeatureRoute
        initialRoute="conversation-follow-up"
        onBack={jest.fn()}
      />,
    );
    await fireEvent.press(chip());
    const sheet = await screen.findByTestId(sheetId);
    await fireEvent(screen.getByTestId('ai-feature-source-detail'), 'layout');
    expect(f.admit).toHaveBeenCalledTimes(1);
    const target =
      event === 'requestClose'
        ? sheet
        : screen.getByRole('button', {
            name: navigationText.close.accessibilityLabel,
          });
    await fireEvent(target, event);
    expect(f.signal.aborted).toBe(true);
    await act(() => f.finish(reference));
    expect(mockServices.readSource).not.toHaveBeenCalled();
    expect(screen.queryByTestId(sheetId)).toBeNull();
    expect(chip()).toBeEnabled();
  },
);

test.each(['denied', 'owner retired'] as const)(
  '%s switches neutral progress to unavailable in the same closable sheet',
  async reason => {
    const f = holdPersonalSourceAdmission(mockResolve);
    await render(
      <AiFeatureRoute
        initialRoute="conversation-follow-up"
        onBack={jest.fn()}
      />,
    );
    await fireEvent.press(chip());
    await screen.findByTestId(sheetId);
    await fireEvent(screen.getByTestId('ai-feature-source-detail'), 'layout');
    await act(() => {
      if (reason === 'owner retired') f.retire();
      f.finish(reason === 'owner retired' ? reference : undefined);
    });
    expect(screen.getByTestId('ai-feature-source-unavailable')).toBeVisible();
    expect(screen.getByTestId(sheetId)).toBeVisible();
    expect(mockServices.readSource).not.toHaveBeenCalled();
    await fireEvent.press(
      screen.getByTestId('conversation-personal-source-close'),
    );
    expect(screen.queryByTestId(sheetId)).toBeNull();
  },
);
