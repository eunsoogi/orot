import { StyleSheet } from 'react-native';
import { NavigationEdgeMenuScrollView } from '../navigation/NavigationEdgeMenuScrollView';
import { AppSymbol } from '../layout/AppSymbol';
import { SectionGlassSelector } from '../layout/SectionGlassSelector';
import { healthRecordCategoryPresentation } from './healthRecordCategoryPresentation';
import { appColors } from '../layout/appColors';
import { t } from '../i18n';
import type { HealthRecordCategory } from './healthRecordsLibraryModel';
import {
  healthRecordCategories,
  healthRecordCategoryTitle,
} from './healthRecordsLibraryModel';
import { appSpacing } from '../layout/appSpacing';

export type HealthRecordFilter = 'all' | HealthRecordCategory;

/** Keep the Records rail and horizontal overflow outside the shared selector. */
export function HealthRecordsCategoryFilter({
  categories = healthRecordCategories(),
  selected,
  onSelect,
  rightBleed = 0,
  touchClearance = 0,
}: {
  readonly rightBleed?: number;
  readonly touchClearance?: number;
  /** Omit for every category; a picker offers only the ones it can use. */
  readonly categories?: readonly HealthRecordCategory[];
  readonly selected: HealthRecordFilter;
  readonly onSelect: (category: HealthRecordFilter) => void;
}) {
  const options: readonly HealthRecordFilter[] = ['all', ...categories];
  return (
    <NavigationEdgeMenuScrollView
      contentContainerStyle={styles.content}
      rightBleed={rightBleed}
      touchClearance={touchClearance}
      showsHorizontalScrollIndicator={false}
      testID="health-record-category-filter"
    >
      <SectionGlassSelector
        options={options.map(id => ({
          id,
          title:
            id === 'all'
              ? t('healthRecords.category.all')
              : healthRecordCategoryTitle(id),
          leading:
            id === 'all' ? undefined : (
              <AppSymbol
                name={healthRecordCategoryPresentation[id].symbol}
                size={18}
                color={selected === id ? appColors.text : appColors.primaryText}
              />
            ),
        }))}
        selected={selected}
        onSelect={onSelect}
        optionTestID={id => `health-record-filter-${id}`}
        glassTestID="health-record-category-selection-glass"
        layout="intrinsic"
        role="button"
      />
    </NavigationEdgeMenuScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingVertical: appSpacing.micro },
});
