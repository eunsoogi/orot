import { t } from '../../i18n';

/** Describe what the saved questions keep. Showing them checks no source, so
 * no notice claims that a record or period changed. */
export function savedVisitQuestionNotice(input: {
  empty: boolean;
  allGenerationMetadataRestored?: boolean;
  hasGeneratedOnly: boolean;
  onlyClarifications: boolean;
  hasQuestionWithoutSourceSpan: boolean;
  hasPeriod: boolean;
  hasGeneratedSources: boolean;
}): string {
  const notice = input.empty
    ? ''
    : input.hasGeneratedOnly
      ? t('visitRestore.generatedOnly')
      : input.allGenerationMetadataRestored
        ? t(
            input.onlyClarifications
              ? 'visitRestore.generationClarificationRestored'
              : 'visitRestore.generationRestored',
          )
        : input.onlyClarifications
          ? t('visitRestore.clarificationsOnly')
          : input.hasQuestionWithoutSourceSpan
            ? t('visitRestore.missingSpan')
            : input.hasPeriod
              ? t('visitRestore.periodRestored')
              : t('visitRestore.missingVersions');
  // Direct public-web citations are not saved on questions; generated parents can retain separate research.
  return input.empty || input.hasGeneratedSources
    ? notice
    : t('visitRestore.webNotSaved', { notice });
}
