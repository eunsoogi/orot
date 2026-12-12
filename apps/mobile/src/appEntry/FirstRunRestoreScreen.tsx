import { useEffect, useRef, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  View,
  type Text,
} from 'react-native';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import SafeAreaLayout from '../layout/SafeAreaLayout';
import { storedDataRecoveryStyles as styles } from './storedDataRecoveryStyles';

export interface FirstRunRestoreAction {
  testID: string;
  title: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'text';
  busy?: boolean;
  accessibilityLabel?: string;
  accessibilityRole?: 'link';
}

type TextRef = ComponentRef<typeof Text>;

const focus = (ref: { current: TextRef | null }) => {
  if (ref.current)
    AccessibilityInfo.sendAccessibilityEvent(ref.current, 'focus');
};

/** One step of the first-run restore: a title, short paragraphs and the
 * actions of that step, in the layout of the stored-records screen. A new
 * step (a new `testID`) moves VoiceOver to its title, because the button the
 * person pressed is gone. */
export function FirstRunRestoreScreen({
  testID,
  title,
  status,
  focusStatus = false,
  paragraphs = [],
  actions = [],
  progress = false,
  alert = false,
}: {
  testID: string;
  title: string;
  /** The current part of a long step, read once each time it changes. */
  status?: string;
  /** Moves VoiceOver to a changed status instead of reading it, for when
   * the action that had focus went away. */
  focusStatus?: boolean;
  paragraphs?: (string | undefined)[];
  actions?: FirstRunRestoreAction[];
  /** Shows an activity indicator for a step that waits. */
  progress?: boolean;
  /** Reads the first paragraph once, for a result such as a failure. */
  alert?: boolean;
}) {
  const shown = paragraphs.filter(
    (paragraph): paragraph is string => !!paragraph,
  );
  const titleRef = useRef<TextRef>(null);
  const statusRef = useRef<TextRef>(null);
  // Read through a ref so that only a new step, or a new status, reads.
  const latest = useRef({ alert, first: shown[0], focusStatus });
  latest.current = { alert, first: shown[0], focusStatus };
  useEffect(() => {
    focus(titleRef);
    const { alert: announce, first } = latest.current;
    if (announce && first) AccessibilityInfo.announceForAccessibility(first);
  }, [testID]);
  useEffect(() => {
    if (!status) return;
    if (latest.current.focusStatus) focus(statusRef);
    else AccessibilityInfo.announceForAccessibility(status);
  }, [status]);
  const indicator = progress ? (
    <ActivityIndicator accessibilityElementsHidden />
  ) : null;
  return (
    <SafeAreaLayout
      scrollable
      outerScrollIndicator
      scrollTestID={`${testID}-scroll`}
      scrollContentStyle={styles.surface}
    >
      <View testID={testID} style={styles.group}>
        {status ? null : indicator}
        <AppText ref={titleRef} accessibilityRole="header" style={styles.title}>
          {title}
        </AppText>
        {status ? (
          <AppText
            ref={statusRef}
            testID={`${testID}-status`}
            style={styles.body}
          >
            {status}
          </AppText>
        ) : null}
        {status ? indicator : null}
        {shown.map((paragraph, index) => (
          <AppText
            key={paragraph}
            accessibilityRole={alert && index === 0 ? 'alert' : undefined}
            selectable
            style={styles.body}
          >
            {paragraph}
          </AppText>
        ))}
        {actions.map(action => (
          <AppButton
            key={action.testID}
            testID={action.testID}
            variant={action.variant}
            title={action.title}
            busy={action.busy}
            accessibilityLabel={action.accessibilityLabel}
            accessibilityRole={action.accessibilityRole}
            onPress={action.onPress}
          />
        ))}
      </View>
    </SafeAreaLayout>
  );
}
