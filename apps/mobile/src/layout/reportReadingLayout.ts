import { StyleSheet } from 'react-native';
import { appSpacing } from './appSpacing';
import { pageHeadingHorizontalInset } from './pageHeadingPresentation';

/** Shared focused column: fill narrow lanes, but never stretch across a wide pane. */
export const focusedContentColumn = {
  alignSelf: 'center',
  width: '100%',
  maxWidth: 720,
  minWidth: 0,
} as const;

/** The route owns the reading column; embedded reports only use its section
 * rhythm so transcript bubbles, dashboard cards and actions keep their chrome. */
export const reportReadingLayout = StyleSheet.create({
  column: {
    ...focusedContentColumn,
    paddingHorizontal: pageHeadingHorizontalInset,
  },
  sections: {
    gap: appSpacing.md,
    minWidth: 0,
  },
  // A painted reading panel needs its own inset inside the page gutter.
  panelInsets: {
    paddingHorizontal: appSpacing.cozy,
    paddingVertical: appSpacing.md,
  },
  insideColumn: {
    paddingHorizontal: appSpacing.none,
  },
});
