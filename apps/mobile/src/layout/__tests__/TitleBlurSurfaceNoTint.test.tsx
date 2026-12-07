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
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';

// The app's TS target is React Native; these narrow declarations describe
// Jest's host-only readback of the native material source.
declare const __dirname: string;
const { readFileSync } = require('node:fs') as {
  readFileSync(path: string, encoding: 'utf8'): string;
};
const { join } = require('node:path') as { join(...parts: string[]): string };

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

function nativeSource(file: string) {
  return readFileSync(join(__dirname, '../../../ios/Navigation', file), 'utf8');
}

test('the native tapered material keeps only a colorless blur', () => {
  const source = nativeSource('ComposerGlassView.swift');
  const update = source.slice(
    source.indexOf('func updateMaterial('),
    source.indexOf('private func updateBackdropMask('),
  );
  const tapered = update.slice(
    update.indexOf('if tapered {'),
    update.indexOf('} else if rectangularMaterial'),
  );
  // The system material's tint, saturation and luminance layers are dropped;
  // its only added color is the caller's own canvas.
  expect(tapered).toContain('UIBlurEffect(style: .systemThinMaterial)');
  expect(tapered).toContain('keepTitleBlurColorless()');
  expect(tapered).toContain(
    'canvas?.withAlphaComponent(TitleBlurRecipe.canvasPull) ?? .clear',
  );
  expect(tapered).not.toMatch(/\.(white|black|gray|systemBackground)\b/);
  // Reduce Transparency fills with the same canvas; other materials keep theirs.
  expect(update).toContain('let canvas = tapered ? canvasColor : nil');
  expect(update).toContain(
    'backgroundColor = canvas ?? .secondarySystemBackground',
  );
  // UIKit rebuilds material layers, so the strip reruns on layout and appearance.
  expect(source).toMatch(
    /override func layoutSubviews\(\)[\s\S]*?keepTitleBlurColorless\(\)/,
  );
  expect(source).toMatch(
    /registerForTraitChanges\(\[UITraitUserInterfaceStyle\.self\]\)[\s\S]*?keepTitleBlurColorless\(\)/,
  );
  const strip = nativeSource('ColorlessBackdropBlur.swift');
  expect(strip).toContain('TitleBlurRecipe.keepsBackdropFilter');
  expect(strip).toContain('layer.backgroundColor = nil');
  expect(strip).toContain('layer.isHidden = !holdsBlur');
  // An unrecognized material falls back to the app-rendered blur, never to
  // a tinted material or sharp, unblurred content. The choice is made again on
  // every layout, so nothing is locked in before the material is mounted.
  const fallback = source.slice(
    source.indexOf('private func keepTitleBlurColorless('),
    source.indexOf('private func updateBackdropMask('),
  );
  expect(fallback).toContain('guard !keepOnlyBackdropBlur() else {');
  expect(fallback).toContain('fallback.removeFromSuperview()');
  expect(fallback).toContain('AppRenderedTitleBlurView(');
  expect(fallback).toContain('fallback.refresh(force: true)');
  expect(fallback).not.toContain('effect = nil');
  expect(source).toContain('let solid = effect == nil\n');
  // The fallback samples only what is painted before it, at any depth.
  const rendered = nativeSource('AppRenderedTitleBlur.swift');
  expect(rendered).toContain('Self.foreground(of: self, in: source)');
  expect(rendered).not.toMatch(/superview\?\.superview/);
});

test('the native canvas prop is exported to React', () => {
  expect(nativeSource('NavigationGlassViewManager.m')).toContain(
    'RCT_EXPORT_VIEW_PROPERTY(canvasColor, UIColor)',
  );
});
