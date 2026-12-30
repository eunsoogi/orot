import type {
  SyntheticVisitReply,
  VisitModelKind,
} from '../../../routes/overview/testSupport/syntheticVisitReplies';
import type { installExecutionPhases } from '../../../routes/overview/testSupport/syntheticExecutionPhases';
import type { Artifacts, Fixture } from './visitQuestionSaveRecords';
import type { visitSaveSurfaces } from './visitQuestionSaveSurface';
export type VisitSaveSceneInput = {
  readonly surface: (typeof visitSaveSurfaces)[number];
  readonly model?: VisitModelKind;
  readonly earlier: number;
  readonly searches?: number;
  /** Evidence numbers that each question cites: 1 to 3 are the periods (sleep,
   * heart rate, symptoms), 4 and later are the earlier AI answers. */
  readonly cites: readonly (readonly number[])[];
  /** Before generation, when only the synthetic records are stored. */
  readonly beforeCreate?: (
    f: Fixture,
    artifacts: Artifacts,
  ) => Promise<unknown>;
  /** Reads after the searches. One that follows a disclosed source needs what
   * the model was sent. */
  readonly reads?: readonly (
    SyntheticVisitReply | ((sent: string) => SyntheticVisitReply)
  )[];
  /** The generated texts, when the usual ones do not fit. */
  readonly texts?: readonly string[];
  /** The reason of every question, when the usual one does not fit. */
  readonly rationale?: string;
  /** How the model asks for the periods. */
  readonly detail?: 'summary' | 'weekly';
  /** After the question is shown and before the save button is pressed. */
  readonly beforeSave?: (f: Fixture) => Promise<unknown>;
  /** Real stock mutation after period tool evidence enters the synthetic model request. */
  readonly scopedMutation?: (f: Fixture) => Promise<unknown>;
  readonly expectGenerationFailure?: true;
  /** After the first press has settled, while the surface is still shown. */
  readonly afterSave?: (shown: {
    readonly f: Fixture;
    readonly save: jest.SpyInstance;
    /** Presses the save button again and waits until the card settled. */
    readonly press: () => Promise<void>;
    /** Unmounts a card and draws it again over the same conversation. */
    readonly redraw: () => Promise<void>;
    readonly emit: ReturnType<typeof installExecutionPhases>;
  }) => Promise<unknown>;
};
