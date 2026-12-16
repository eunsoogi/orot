/** Whether the app is in the foreground. The lookup-answer limits count only
 * active time: the app switcher, background or a locked device pause them, so a
 * return alone never stops a reply or clears what is on screen. */
export interface LookupAnswerActivity {
  isActive(): boolean;
  /** Returns the unsubscribe function. */
  subscribe(listener: (active: boolean) => void): () => void;
}

const alwaysActive: LookupAnswerActivity = {
  isActive: () => true,
  subscribe: () => () => undefined,
};

let current = alwaysActive;

/** The host registers its app state once. Returns a function that restores the default. */
export function registerLookupAnswerActivity(activity: LookupAnswerActivity): () => void {
  current = activity;
  return () => {
    if (current === activity) current = alwaysActive;
  };
}

export function lookupAnswerActivity(): LookupAnswerActivity {
  return current;
}
