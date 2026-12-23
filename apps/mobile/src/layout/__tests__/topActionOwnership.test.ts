export {};

// Jest's host-only file access; the app's TS target has no Node types.
declare const __dirname: string;
const { readdirSync, readFileSync } = require('node:fs') as {
  readdirSync(path: string, options: { recursive: true }): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
};
const { join } = require('node:path') as { join(...parts: string[]): string };

/**
 * #4515: Settings and every button at the top of a screen, a modal or a viewer
 * come from one row, on one line, over the content. A screen registers its
 * buttons with `useNavigationRouteActions`; a modal passes them to
 * `FloatingTopActionHost`. Neither draws or places them.
 *
 * The files below use the same glass circle for something else. Add one only
 * after the owner agreed that its button is not at the top of a screen.
 */
const otherGlassButtons: Record<string, string> = {
  'diet/MealReviewEditButton.tsx': 'beside a row of the meal review',
  'diseaseHypotheses/SummaryHeader.tsx':
    'in the scrolled page, only where no navigation shell holds it',
  'layout/ModalShortRailCloseEscape.tsx':
    'Close beside content when a side rail is too short',
  'navigation/NavigationCommitControls.tsx':
    'Save and Cancel above the bottom dock',
  'navigation/NavigationUnfitRailEscape.tsx':
    'More beside content when a side rail is too short',
  'providers/selection/FeatureModelSelectorRow.tsx': 'a menu in a settings row',
  'ragConversation/ConversationHeaderActions.tsx':
    'in the page, only where no navigation shell holds them',
  'ragConversation/ConversationHistoryHeader.tsx': 'in the scrolled list',
  'ragConversation/ConversationJumpToLatest.tsx': 'above the composer',
  'recording/RecordingLibraryHeading.tsx': 'in the scrolled list',
  'recording/RecordingLibraryRowFace.tsx': 'Play in a row of the list',
  'recording/RecordingPlaybackButton.tsx': 'Play beside a recording',
  'recording/RecordingScreenHeader.tsx':
    'in the page, only where no navigation shell holds it',
  'recording/RecordingSessionPanel.tsx': 'the record controls',
  'voiceConversation/VoiceConversationControl.tsx': 'in the composer',
  'voiceSettings/LiveVoiceCatalogSelect.tsx': 'a menu in a settings row',
};

/** The glass of the side rail and the bottom bar; its owners are the shell and
 * the two modal surfaces that share the measured side rail. */
const railOwners = [
  'layout/ConfirmActionSheetSurface.tsx',
  'layout/FullScreenPhotoViewer.tsx',
  'layout/ModalGlassCloseAction.tsx',
];

const root = join(__dirname, '..', '..');
const sources = readdirSync(root, { recursive: true })
  .filter(
    path =>
      /\.tsx?$/.test(path) &&
      !/(^|\/)(__tests__|testSupport)\/|\.test\.tsx?$/.test(path),
  )
  .map(path => ({ path, text: readFileSync(join(root, path), 'utf8') }));

/** Files that import a value, not only a type, from the module. */
function importers(module: string, files = sources) {
  const pattern = new RegExp(
    `import\\s+(?!type\\b)(?:[^;]*?)from\\s+'[^']*/${module}'`,
  );
  return files
    .filter(({ text }) => pattern.test(text))
    .map(({ path }) => path)
    .sort();
}

test('one row draws the top buttons of every screen, modal and viewer', () => {
  expect(importers('FloatingTopActionRow')).toEqual([
    'layout/FloatingTopActionHost.tsx',
    'navigation/NavigationTopChrome.tsx',
  ]);
});

test('no other file draws the glass circle of a top button', () => {
  expect(importers('GlassIconButton')).toEqual(
    [
      'layout/FloatingTopActionRow.tsx',
      ...Object.keys(otherGlassButtons),
    ].sort(),
  );
});

test('no screen draws the glass of the rail or the bottom bar itself', () => {
  for (const module of ['NavigationActionButton', 'NavigationGlassSurface'])
    expect(
      importers(module).filter(path => !path.startsWith('navigation/')),
    ).toEqual(railOwners);
});

test('the check fails for a new screen that draws its own top button', () => {
  const screen = {
    path: 'newFeature/NewScreen.tsx',
    text: `import { View } from 'react-native';
import { GlassIconButton } from '../layout/GlassIconButton';
export const NewScreen = () => <GlassIconButton symbolName="plus" />;`,
  };
  expect(importers('GlassIconButton', [...sources, screen])).toContain(
    screen.path,
  );
});
