import { StyleSheet } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { SettingsListRowFrame } from './SettingsListRowFrame';
import { SettingsInformationButton } from './SettingsInformationButton';
import { settingsSubsectionStyles as styles } from './SettingsSubsection';

/** Permission notes are read-only; system grants remain owned by iOS. */
export function SettingsPermissionRow({
  detail,
  last = false,
  summary,
  testID,
  title,
}: {
  readonly detail?: string;
  readonly last?: boolean;
  readonly summary: string;
  readonly testID: string;
  readonly title: string;
}) {
  return (
    <SettingsListRowFrame last={last}>
      <Text style={[styles.rowTitle, permissionStyles.label]}>{title}</Text>
      <SettingsInformationButton
        title={title}
        message={detail ? `${summary}\n\n${detail}` : summary}
        testID={testID}
      />
    </SettingsListRowFrame>
  );
}

const permissionStyles = StyleSheet.create({ label: { flex: 1 } });
