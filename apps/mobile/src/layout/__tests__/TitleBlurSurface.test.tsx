import { fireEvent, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import { MedicalDocumentLibraryHeader } from '../../medicalDocuments/MedicalDocumentLibraryHeader';
import { OverviewConversationSurface } from '../../routes/overview/OverviewConversationSurface';
import { ConversationWorkspace } from '../../ragConversation/ConversationWorkspace';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';

jest.mock('../../assistantAppearance/AssistantAppearanceProvider', () => ({
  useAssistantAppearance: () => ({ ready: true }),
}));
jest.mock('../../assistantAppearance/AssistantHeader', () => ({
  AssistantHeader: () => null,
  activityLabel: () => '',
}));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));

const hidden = { includeHiddenElements: true };
const session: ConversationSession = {
  id: 1,
  title: 'Synthetic conversation',
  createdAt: '2035-01-01T00:00:00Z',
  draft: '',
  busy: false,
  error: '',
  messages: [],
  pendingMessage: null,
};

function expectPassiveMaterial(frameTestID: string, materialTestID: string) {
  const frame = screen.getByTestId(frameTestID, hidden);
  expect(frame.props.pointerEvents).toBe('none');
  expect(frame.props.accessibilityElementsHidden).toBe(true);
  expect(frame.props.importantForAccessibility).toBe('no-hide-descendants');
  const material = screen.getByTestId(materialTestID, hidden);
  expect(frame).toContainElement(material);
  expect(screen.queryByTestId(materialTestID)).toBeNull();
  return { frame, material };
}

test('the medical document library title keeps its tapered blur', async () => {
  const onHeight = jest.fn();
  await render(
    <MedicalDocumentLibraryHeader
      title="Synthetic library"
      scrollsWithRows={false}
      onHeight={onHeight}
    />,
  );
  const { frame, material } = expectPassiveMaterial(
    'medical-document-header-material-frame',
    'medical-document-header-material',
  );
  expect(frame).toHaveStyle({ top: 0, start: 0, end: 0, bottom: -52 });
  expect(material).toHaveProp('taperedMaterialHeight', 66 + 52);
  expect(material).toHaveProp('solidTaperBottomInset', 40);
  await fireEvent(
    screen.getByTestId('medical-document-library-header'),
    'layout',
    {
      nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 0 } },
    },
  );
  expect(onHeight).not.toHaveBeenCalled();
  await fireEvent(
    screen.getByTestId('medical-document-library-header'),
    'layout',
    {
      nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 80 } },
    },
  );
  expect(onHeight).toHaveBeenCalledWith(80);
  expect(material).toHaveProp('taperedMaterialHeight', 80 + 52);
});

test.each([
  [
    'At a Glance',
    () => (
      <OverviewConversationSurface session={session} composer={null}>
        <View testID="synthetic-dashboard" />
      </OverviewConversationSurface>
    ),
  ],
  [
    'Conversation',
    () => (
      <ConversationWorkspace
        session={session}
        sourceActions={{ onOpenSource: jest.fn(), onLinkError: jest.fn() }}
        composer={null}
      >
        <View testID="synthetic-history" />
      </ConversationWorkspace>
    ),
  ],
])('the %s profile uses the shared title blur', async (_screen, scene) => {
  await render(scene());
  const profile = screen.getByTestId('assistant-floating-profile-frame');
  const { frame, material } = expectPassiveMaterial(
    'assistant-floating-profile-material-frame',
    'assistant-floating-profile-material',
  );
  expect(profile).toContainElement(frame);
  expect(frame).toHaveStyle({ top: 0, start: 0, end: 0, bottom: -40 });
  expect(material).toHaveProp('solidTaperBottomInset', 40);
  expect(
    screen.queryByTestId('assistant-floating-gradient', hidden),
  ).toBeNull();
  await fireEvent(profile, 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 96 } },
  });
  expect(material).toHaveProp('taperedMaterialHeight', 96 + 40);
  // The profile keeps its own padding and touch pass-through.
  expect(profile.props.pointerEvents).toBe('box-none');
  expect(profile).toHaveStyle({ paddingTop: 8, paddingBottom: 8 });
});
