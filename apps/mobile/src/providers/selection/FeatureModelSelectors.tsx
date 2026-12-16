import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import { AppSymbol } from '../../layout/AppSymbol';
import { AppText } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { appTypography } from '../../layout/appTypography';
import { settingsListSurface } from '../../routes/settingsListColors';
import { SettingsListRowFrame } from '../../routes/SettingsListRowFrame';
import {
  SystemSelectionMenu,
  type SystemSelectionChoice,
} from '../../layout/GlassIconButton';

type Choice = SystemSelectionChoice;
type Field = 'provider' | 'model' | 'tool';
type ModelField = Readonly<{
  selected?: Choice;
  options: readonly Choice[];
  onSelect(id: string): void;
  disabled?: boolean;
}>;

/** A provider is a filter until the user chooses and confirms an actual model. */
export function FeatureModelSelectors({
  testID,
  provider,
  model,
  providers,
  models,
  disabled,
  onProvider,
  onModel,
  onEngage,
  catalogAction,
  catalogStatus,
  details,
  tool,
}: {
  readonly testID: string;
  readonly provider?: Choice;
  readonly model?: Choice;
  readonly providers: readonly Choice[];
  readonly models: readonly Choice[];
  readonly disabled?: boolean;
  readonly active?: boolean;
  readonly onProvider: (id: string) => void;
  readonly onModel: (id: string) => void;
  readonly onEngage: () => void;
  readonly catalogAction?: ReactNode;
  readonly catalogStatus?: ReactNode;
  readonly details?: ReactNode;
  readonly tool?: ModelField;
}) {
  const row = (
    field: Field,
    selected: Choice | undefined,
    options: readonly Choice[],
    select: (id: string) => void,
    fieldDisabled = false,
  ) => {
    const label = t(
      field === 'provider'
        ? 'modelSettings.featureProvider'
        : field === 'tool'
          ? 'modelSettings.liveResponsesTitle'
          : 'modelSettings.featureModel',
    );
    const value = selected?.label ?? t('modelSettings.featureNotSelected');
    const refresh = field === 'model' ? catalogAction : null;
    return (
      <View style={styles.fieldRow}>
        <View style={styles.fieldControl}>
          <SystemSelectionMenu
            label={label}
            value={value}
            selected={selected?.id}
            choices={options}
            disabled={disabled || fieldDisabled}
            testID={testID + '-' + field}
            onSelect={id => {
              onEngage();
              select(id);
            }}
          >
            <View style={styles.row}>
              <SettingsListRowFrame last={field === (tool ? 'tool' : 'model')}>
                <AppText style={styles.label}>{label}</AppText>
                <AppText style={styles.value}>{value}</AppText>
                <AppSymbol
                  name="chevron.up.chevron.down"
                  size={12}
                  color={appColors.secondary}
                />
              </SettingsListRowFrame>
            </View>
          </SystemSelectionMenu>
        </View>
        {refresh ? (
          <View style={styles.refresh} testID={testID + '-model-refresh-lane'}>
            {refresh}
          </View>
        ) : null}
      </View>
    );
  };
  return (
    <View style={settingsListSurface} testID={testID}>
      {row('provider', provider, providers, onProvider)}
      {row('model', model, models, onModel)}
      {tool
        ? row('tool', tool.selected, tool.options, tool.onSelect, tool.disabled)
        : null}
      {catalogStatus}
      {details}
    </View>
  );
}

export function FeatureModelGroup({
  title,
  children,
  testID,
}: {
  readonly title: string;
  readonly children: ReactNode;
  readonly testID: string;
}) {
  return (
    <View style={styles.group} testID={testID}>
      <AppText accessibilityRole="header" style={appTypography.title3}>
        {title}
      </AppText>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: appSpacing.sm },
  row: { paddingHorizontal: appSpacing.lg },
  label: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  value: {
    flexShrink: 1,
    minWidth: 0,
    color: appColors.text,
    textAlign: 'right',
  },
  fieldRow: { flexDirection: 'row', alignItems: 'center' },
  fieldControl: { flex: 1, minWidth: 0 },
  refresh: { flexShrink: 0, paddingRight: appSpacing.sm },
});
