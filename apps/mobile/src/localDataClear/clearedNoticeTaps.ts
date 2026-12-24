let cleared = false;

/** From here on until the app closes, iOS may show a notification of a visit
 * or conversation that the person deleted with everything else. */
export function noteClearedNotices() {
  cleared = true;
}

/** Such a tap opens the app without data. There is nothing to explain: the
 * person deleted it, and no other visit or reply took its place. */
export const mayOpenClearedNotice = () => cleared;
