/** Use only the importer-supported display formats; native still verifies the actual stored file. */
export function isSavedMedicalDocumentPreviewableFile(title?: string | null) {
  return typeof title === 'string' && /\.(?:pdf|txt)$/iu.test(title);
}
