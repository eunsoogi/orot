import { useContext, type ComponentProps } from 'react';
import { View } from 'react-native';
import { AppButton as Button } from '../layout/AppButton';
import { navigationText } from '../i18n/navigation';
import { recordingControlStyles as styles } from './RecordingControls.styles';
import RecordingScreenHeader from './RecordingScreenHeader';
import { NavigationPrimaryActionContext } from '../navigation/useNavigationPrimaryAction';

/** Only the standalone header has a local Back row. A routed floated title must not leave an empty row. */
export function RecordingRouteHeader({
  showLocalBack,
  onBack,
  ...props
}: ComponentProps<typeof RecordingScreenHeader> & {
  readonly showLocalBack: boolean;
  readonly onBack: () => void;
}) {
  const host = useContext(NavigationPrimaryActionContext);
  if (!showLocalBack && host && props.onOpenSavedRecordings)
    return <RecordingScreenHeader {...props} />;
  return (
    <View style={styles.header}>
      {showLocalBack ? (
        <View style={styles.back}>
          <Button
            accessibilityLabel={navigationText.back.accessibilityLabel}
            onPress={onBack}
            testID="recording-back"
            title={navigationText.back.label}
          />
        </View>
      ) : null}
      <View style={styles.headerTitle}>
        <RecordingScreenHeader {...props} allowTitleDock={false} />
      </View>
    </View>
  );
}
