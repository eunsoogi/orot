import '../../../test-support/mocks/focusedRoute';
import '../../../test-support/mocks/hiddenAssistantHeader';
import { titleSession } from '../testSupport/titleSession';
import { render, screen } from '@testing-library/react-native';
import * as Native from 'react-native';
import { StyleSheet, View } from 'react-native';
import {
  MedicalDocumentLibraryHeader,
  MedicalDocumentLibraryScrollingMaterial,
} from '../../medicalDocuments/MedicalDocumentLibraryHeader';
import { OverviewConversationSurface } from '../../routes/overview/OverviewConversationSurface';
import { ConversationWorkspace } from '../../ragConversation/ConversationWorkspace';
import { appColors } from '../appColors';

jest.mock('../../assistantAppearance/AssistantAppearanceProvider', () => ({
  useAssistantAppearance: () => ({ ready: true }),
}));

const hidden = { includeHiddenElements: true };
const session = titleSession();

const profile = {
  frame: 'assistant-floating-profile-material-frame',
  material: 'assistant-floating-profile-material',
  host: 'assistant-floating-profile-frame',
};
const library = {
  frame: 'medical-document-header-material-frame',
  material: 'medical-document-header-material',
};

// Every caller of the shared title blur, each with its material test IDs.
const callers = [
  [
    'At a Glance profile',
    profile,
    () => (
      <OverviewConversationSurface session={session} composer={null}>
        <View testID="synthetic-dashboard" />
      </OverviewConversationSurface>
    ),
  ],
  [
    'Conversation profile',
    profile,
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
  [
    'medical document library pinned title',
    { ...library, host: 'medical-document-library-header' },
    () => (
      <MedicalDocumentLibraryHeader
        title="Synthetic library"
        scrollsWithRows={false}
        onHeight={jest.fn()}
      />
    ),
  ],
  [
    'medical document library scrolling title',
    { ...library, host: 'medical-document-scrolling-material' },
    () => (
      <MedicalDocumentLibraryScrollingMaterial
        height={66}
        scrollY={new Native.Animated.Value(0)}
      />
    ),
  ],
] as const;

const tintKeys = [
  'backgroundColor',
  'opacity',
  'tintColor',
  'overlayColor',
  'borderColor',
  'shadowColor',
] as const;

function expectNoTint(node: ReturnType<typeof screen.getByTestId>) {
  const style = StyleSheet.flatten(node.props.style) ?? {};
  for (const key of tintKeys) {
    expect(style).not.toHaveProperty(key);
    expect(node.props).not.toHaveProperty(key);
  }
}

afterEach(() => jest.restoreAllMocks());

describe.each(['light', 'dark'] as const)('%s appearance', scheme => {
  beforeEach(() => {
    jest.spyOn(Native, 'useColorScheme').mockReturnValue(scheme);
  });

  test.each(callers)(
    'the %s shows the bare blur with no tint or overlay',
    async (_caller, ids, scene) => {
      await render(scene());
      const frame = screen.getByTestId(ids.frame, hidden);
      const material = screen.getByTestId(ids.material, hidden);
      // The native material is the frame's only child: no scrim, gradient or
      // colored sibling is drawn over or under the blur.
      expect(frame.children).toHaveLength(1);
      expect(frame.children[0]).toBe(material);
      expect(material.children).toHaveLength(0);
      expectNoTint(frame);
      expectNoTint(material);
      // The material knows the screen canvas it sits on, so it can only pull
      // content toward that color and never lift an empty canvas.
      expect(material.props.canvasColor).toBe(appColors.background);
      // The tapered blur itself, passive layout and touch pass-through stay.
      expect(material.props.taperedMaterialHeight).toBeGreaterThan(0);
      expect(material.props.solidTaperBottomInset).toBe(40);
      expect(material.props.pointerEvents).toBe('none');
      expect(frame.props.pointerEvents).toBe('none');
      expect(frame.props.accessibilityElementsHidden).toBe(true);
      expect(screen.getByTestId(ids.host, hidden).props.pointerEvents).toBe(
        'box-none',
      );
    },
  );
});
