import { formatDateTime, t } from '../i18n';
import { generatedMaterialTitles } from '../i18n/generatedMaterialTitles';
import { AppText } from '../layout/AppText';
import {
  VirtualMaterialLibraryRows,
  MaterialLibraryRow,
} from '../layout/MaterialLibraryRows';
import {
  GeneratedReportDescription,
  GeneratedReportLibraryHeading,
} from '../generatedReports/GeneratedReportRows';
import { GeneratedMaterialPickerSurface } from './GeneratedMaterialPickerSurface';
import {
  ambiguousPickerDateRows,
  generatedMaterialTitle,
  savedLabel,
} from './savedAttachmentLabel';
import type { generatedMaterialSelection } from './generatedMaterialSelection';

type Catalog = NonNullable<
  Awaited<ReturnType<typeof generatedMaterialSelection>>
>;
type Preview = Catalog['rows'][number];

function pickerTitle(item: Preview) {
  if (item.kind === 'daily') return generatedMaterialTitles.daily_report;
  if (item.kind === 'disease_possibilities')
    return generatedMaterialTitles.possibilities;
  if (item.kind === 'health_summary')
    return generatedMaterialTitles.health_summary;
  return generatedMaterialTitle(item.kind);
}

function pickerDate(item: Preview) {
  return formatDateTime(new Date(item.savedAt));
}

/** Matches the saved browser but sends the original opaque preview to the draft. */
export function GeneratedMaterialPickerBody({
  page,
  close,
  select,
}: {
  readonly page: Catalog | 'loading' | 'failed';
  readonly close: () => void;
  readonly select: (preview: Preview, label: string) => void;
}) {
  const rows = typeof page === 'string' ? [] : page.rows;
  const ambiguousDates = ambiguousPickerDateRows(rows, item => [
    pickerTitle(item),
    pickerDate(item),
  ]);
  return (
    <GeneratedMaterialPickerSurface close={close}>
      <VirtualMaterialLibraryRows
        accessibilityLabel={t('ragConversation.material.select')}
        groupTestID="generated-report-rows"
        rows={rows}
        keyExtractor={(_, index) => String(index)}
        ListHeaderComponent={
          <>
            <GeneratedReportLibraryHeading />
            <GeneratedReportDescription destination />
          </>
        }
        ListEmptyComponent={
          <AppText accessibilityRole="alert">
            {t(
              page === 'loading'
                ? 'ragConversation.loading'
                : page === 'failed'
                  ? 'ragConversation.material.unavailable'
                  : 'ragConversation.material.empty',
            )}
          </AppText>
        }
        renderRow={(item, index) => {
          const title = pickerTitle(item);
          const label = savedLabel(item.savedAt, index);
          return (
            <MaterialLibraryRow
              title={title}
              summary={ambiguousDates.has(index) ? label : pickerDate(item)}
              accessibilityLabel={title + ', ' + label}
              testID={`generated-material-option-${index}`}
              divider={index + 1 < rows.length}
              onPress={() => select(item, label)}
            />
          );
        }}
      />
    </GeneratedMaterialPickerSurface>
  );
}
