/** The first line of Orot's own bundle that runs. `index.js` imports this file
 * before anything else, so loading the app's modules counts as JavaScript time.
 * React Native's own setup runs shortly earlier and is not included. */
export const javaScriptStartedAt = performance.now();
