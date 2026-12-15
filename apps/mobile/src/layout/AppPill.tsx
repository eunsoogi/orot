import { StyleSheet } from 'react-native';
import { AppText } from './AppText';
import { appColors, type AppColorToken } from './appColors';
import { appRadii } from './appRadii';
import { appSpacing } from './appSpacing';
import { appFontSizes } from './appTypography';

/** Token pairs of each pill tone; tests compute their contrast from these. */
export const appPillTones = {
  /** A fact that holds, such as a supported route. */
  filled: { background: 'primarySoft', text: 'primaryText' },
  /** A qualifier that its words explain, never color alone. */
  neutral: { background: 'background', text: 'secondary' },
} as const satisfies Record<
  string,
  { readonly background: AppColorToken; readonly text: AppColorToken }
>;
export type AppPillTone = keyof typeof appPillTones;

/**
 * The app's one badge: a capsule of caption text. It is not a control, so it
 * takes no role, press handler or 44-point target, and its container decides
 * what VoiceOver reads. No line limit or fixed height: at large text sizes a
 * long label wraps inside the capsule and the pill grows.
 */
export function AppPill({
  label,
  tone,
  testID = 'app-pill',
}: {
  readonly label: string;
  readonly tone: AppPillTone;
  readonly testID?: string;
}) {
  return (
    <AppText style={[styles.pill, styles[tone]]} testID={testID}>
      {label}
    </AppText>
  );
}

const styles = StyleSheet.create({
  pill: {
    borderRadius: appRadii.full,
    fontSize: appFontSizes.caption,
    fontWeight: '600',
    paddingHorizontal: appSpacing.sm,
    paddingVertical: appSpacing.micro,
  },
  filled: {
    backgroundColor: appColors[appPillTones.filled.background],
    color: appColors[appPillTones.filled.text],
  },
  neutral: {
    backgroundColor: appColors[appPillTones.neutral.background],
    color: appColors[appPillTones.neutral.text],
  },
});
