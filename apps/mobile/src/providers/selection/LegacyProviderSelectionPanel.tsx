import type { ComponentProps, ReactNode } from 'react';
import { ModelSelectionTabs } from './ModelSelectionTabs';
import { ProviderSelectionChoices } from './ProviderSelectionChoices';
import type { ProviderSelection } from './types';

type Choices = ComponentProps<typeof ProviderSelectionChoices>;
type Tabs = ComponentProps<typeof ModelSelectionTabs>;
export function LegacyProviderSelectionPanel({
  calendarOptions,
  onCalendarStateChange,
  children,
  savedSelection,
  ...choices
}: Choices & {
  readonly savedSelection: ProviderSelection | null;
  readonly children: ReactNode;
  readonly calendarOptions: Tabs['calendarOptions'];
  readonly onCalendarStateChange: Tabs['onCalendarStateChange'];
}) {
  const { presentation, pendingOption, chatGPTSetup, apiKeyCatalog, saving } =
    choices;
  return (
    <ModelSelectionTabs
      onCalendarStateChange={onCalendarStateChange}
      calendarOptions={calendarOptions}
      chatGPTSetup={chatGPTSetup}
      apiKeyCatalog={apiKeyCatalog}
      enabled={presentation === 'settings-provider'}
      locked={saving || pendingOption !== null}
      onOpenAccounts={chatGPTSetup?.onOpenAccounts}
    >
      {presentation !== 'settings-accounts' ? (
        <ProviderSelectionChoices
          {...choices}
          preferredProviderId={
            presentation === 'settings-provider'
              ? savedSelection?.providerId
              : undefined
          }
        />
      ) : null}
      {children}
    </ModelSelectionTabs>
  );
}
