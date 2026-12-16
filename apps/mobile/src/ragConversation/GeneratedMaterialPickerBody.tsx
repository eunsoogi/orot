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
import { generatedMaterialTitle, savedLabel } from './savedAttachmentLabel';
import type { generatedMaterialSelection } from './generatedMaterialSelection';

type Catalog = NonNullable<
  Awaited<ReturnType<typeof generatedMaterialSelection>>
>;
type Preview = Catalog['rows'][number];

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
  return (
    <GeneratedMaterialPickerSurface close={close}>
      <VirtualMaterialLibraryRows
        accessibilityLabel={t('ragConversation.material.select')}
        groupTestID="generated-report-rows"
        rows={typeof page === 'string' ? [] : page.rows}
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
          const title =
            item.kind === 'daily'
              ? generatedMaterialTitles.daily_report
              : item.kind === 'disease_possibilities'
                ? generatedMaterialTitles.possibilities
                : item.kind === 'health_summary'
                  ? generatedMaterialTitles.health_summary
                  : generatedMaterialTitle(item.kind);
          const label = savedLabel(item.savedAt, index);
          return (
            <MaterialLibraryRow
              title={title}
              summary={formatDateTime(new Date(item.savedAt))}
              accessibilityLabel={title + ', ' + label}
              testID={`generated-material-option-${index}`}
              divider={typeof page !== 'string' && index + 1 < page.rows.length}
              onPress={() => select(item, label)}
            />
          );
        }}
      />
    </GeneratedMaterialPickerSurface>
  );
}
