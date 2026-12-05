/**
 * Provider-facing rules for imported medical documents (for example checkup
 * results). Every document excerpt is an app-authored `medical_document:`
 * JSON value with the excerpt lines inside; these rules tell the model how to use it.
 * They restate safety limits that apply to all features: copy only stated
 * values, never estimate missing ones, never diagnose from a document.
 */
export const MEDICAL_DOCUMENT_SEARCH_GUIDANCE =
  'Imported medical documents such as checkup results are searched when the query names their topic, test or title. ' +
  'Each document excerpt is a medical_document object giving its title, the user-confirmed examDate or examDateStatus unknown, importedAt, and the excerpt lines. ';

export const MEDICAL_DOCUMENT_USE_GUIDANCE =
  'When you use an imported medical document, name its title and exam date; if examDateStatus is unknown say the exam date is unconfirmed and never use importedAt as the exam date. ' +
  'Copy document values and units exactly, do not estimate values the document does not state, and do not diagnose from the document. ' +
  'Report document limits listed in search coverage gaps.';

/** Health Record Summary: its main readers cannot see documents, so it must search for them. */
export const MEDICAL_DOCUMENT_SUMMARY_GUIDANCE =
  'Also search by topic for imported medical documents such as checkup results, using local-medical-documents when it is available and otherwise the personal-record tool without view=health_overview; health_overview and local-health-context do not include them. Summarize relevant document facts in their own section. ' +
  MEDICAL_DOCUMENT_USE_GUIDANCE +
  ' ';
