/** An independently settled read held only until the immediate local handoff. */
export type RecordingRevisionWitness = { current(): boolean; dispose(): void };
export type HoldRecordingRevision = () => Promise<
  RecordingRevisionWitness | undefined
>;
