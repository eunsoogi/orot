import { ActivityIndicator, View } from 'react-native';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import SafeAreaLayout from '../layout/SafeAreaLayout';
import { storedDataRecoveryStyles as styles } from './storedDataRecoveryStyles';

export interface FirstRunRestoreAction {
  testID: string;
  title: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'text';
}

/** One step of the first-run restore: a title, short paragraphs and the
 * actions of that step, in the layout of the stored-records screen. */
export function FirstRunRestoreScreen({
  testID,
  title,
  paragraphs = [],
  actions = [],
  progress = false,
  alert = false,
}: {
  testID: string;
  title: string;
  paragraphs?: (string | undefined)[];
  actions?: FirstRunRestoreAction[];
  /** Shows an activity indicator for a step that waits. */
  progress?: boolean;
  /** Announces the first paragraph, for a failure. */
  alert?: boolean;
}) {
  const shown = paragraphs.filter(
    (paragraph): paragraph is string => !!paragraph,
  );
  return (
    <SafeAreaLayout
      scrollable
      outerScrollIndicator
      scrollTestID={`${testID}-scroll`}
      scrollContentStyle={styles.surface}
    >
      <View testID={testID} style={styles.group}>
        {progress ? <ActivityIndicator accessibilityElementsHidden /> : null}
        <AppText accessibilityRole="header" style={styles.title}>
          {title}
        </AppText>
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
            onPress={action.onPress}
          />
        ))}
      </View>
    </SafeAreaLayout>
  );
}
