import { supportedLanguages, type SupportedLanguage } from '../../i18n';
import { ko } from '../../i18n/ko';

/** Every shipped catalog. A second language must bring its own here before
 * this compiles, so its Memory texts meet the same checks. */
export const catalogs: Record<SupportedLanguage, typeof ko> = { ko };

/** The texts that say what AI reads of saved memories, in each language. */
export const savedMemoryTexts = supportedLanguages.map(language => {
  const copy = catalogs[language];
  return {
    privacy: copy['savedMemory.privacy'],
    reportOrigin: copy['savedMemory.generatedReportOrigin'],
    routine: copy['settings.routineMemory.description'],
    authoredNote: copy['settings.authoredNoteMemory.description'],
    dailyLink: copy['settings.dailyReportMemory.description'],
    visitLink: copy['settings.visitQuestionsLinkMemory.description'],
  };
});
