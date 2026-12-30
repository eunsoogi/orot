import type { RefObject } from 'react';
import type { HostInstance } from 'react-native';
import { t } from '../../i18n';
import { ConsentAllRow, ConsentGroup, ConsentItemRow } from './ConsentRows';
import type { DisclosureItem, DisclosureItems } from './useDisclosureItems';

const testIDs = {
  transfer: 'inference-disclosure-transfer',
  overseas: 'inference-disclosure-overseas-transfer',
} as const;

/** One tick for everything, then each required item with its own full text. */
export function InferenceDisclosureItems({
  choice: { items, ticks, all, toggle, toggleAll, open },
  details,
  titles,
}: {
  readonly choice: DisclosureItems;
  readonly details: Readonly<
    Record<DisclosureItem, RefObject<HostInstance | null>>
  >;
  readonly titles: Readonly<Record<DisclosureItem, string>>;
}) {
  return (
    <>
      <ConsentGroup>
        <ConsentAllRow
          checked={all}
          onToggle={toggleAll}
          testID="inference-disclosure-all-checkbox"
        />
      </ConsentGroup>
      <ConsentGroup
        caption={{
          text: t('inferenceDisclosure.withdraw'),
          testID: 'inference-disclosure-caption',
        }}
        testID="inference-disclosure-items"
      >
        {items.map((item, index) => (
          <ConsentItemRow
            checked={ticks[item]}
            detailRef={details[item]}
            key={item}
            last={index === items.length - 1}
            onOpen={() => open(item)}
            onToggle={() => toggle(item)}
            testID={testIDs[item]}
            title={titles[item]}
          />
        ))}
      </ConsentGroup>
    </>
  );
}
