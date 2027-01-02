/** Check the live owner and protection before setup and again at writer entry. */
export async function prepareReportBookmarkWrite(
  ensure: () => Promise<void>,
  current: () => boolean,
  confirmProtected?: () => Promise<boolean | null>,
) {
  const admitted = async () =>
    current() &&
    (!confirmProtected || (await confirmProtected()) === true) &&
    current();
  if (!(await admitted())) return false;
  await ensure();
  return admitted();
}
