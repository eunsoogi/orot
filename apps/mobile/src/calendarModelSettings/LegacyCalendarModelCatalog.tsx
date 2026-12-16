import type { ComponentProps } from 'react';
import { AppText as Text } from '../layout/AppText';
import { t } from '../i18n';
import { ProviderSelectionChoices } from '../providers/selection/ProviderSelectionChoices';
import {
  CalendarApiCatalogChoices,
  calendarModelRequirements as requirements,
} from './CalendarApiCatalogChoices';
import type { ProviderSelectionOption } from '../providers/selection/types';

type Common = Pick<
  ComponentProps<typeof ProviderSelectionChoices>,
  'options' | 'chatGPTSetup' | 'apiKeyCatalog' | 'loading' | 'saving'
>;
type Rows = Pick<
  ComponentProps<typeof CalendarApiCatalogChoices>,
  'connected' | 'displayed' | 'fresh' | 'refresh' | 'selected'
>;
export function LegacyCalendarModelCatalog({
  standard,
  rows,
  savedReadOnly,
  savedOption,
  pending,
  choose,
  refreshing,
  apiFirst,
  preferredProviderId,
}: {
  readonly standard: Common;
  readonly rows: Rows;
  readonly savedReadOnly?: ProviderSelectionOption;
  readonly savedOption?: ProviderSelectionOption;
  readonly pending: ProviderSelectionOption | null;
  readonly choose: (value: ProviderSelectionOption) => void;
  readonly refreshing: boolean;
  readonly apiFirst: boolean;
  readonly preferredProviderId?: string;
}) {
  const standardChoices = (
    <ProviderSelectionChoices
      key="calendar-standard-catalog"
      {...standard}
      preferredProviderId={preferredProviderId}
      cachedOptions={savedReadOnly ? [savedReadOnly] : []}
      pendingOption={pending}
      requirements={requirements}
      presentation="settings-provider"
      selectedOption={savedOption ?? savedReadOnly}
      onChoose={choose}
    />
  );
  const api = (
    <CalendarApiCatalogChoices
      key="calendar-api-catalog"
      {...rows}
      busy={refreshing || standard.saving}
      disabled={refreshing || standard.loading || standard.saving}
      rowStart={standard.options.length}
      choose={choose}
      onOpenAccounts={
        standard.saving ? undefined : standard.chatGPTSetup?.onOpenAccounts
      }
    />
  );
  return (
    <>
      <Text>{t('modelSettings.calendarPurpose')}</Text>
      {apiFirst ? api : standardChoices}
      {apiFirst ? standardChoices : api}
    </>
  );
}
