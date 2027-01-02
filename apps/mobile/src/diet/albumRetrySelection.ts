import type { AlbumImportOperation } from './albumImportOperation';
import type {
  MealPhotoImportFailure,
  MealPhotoImportResult,
  MealPhotoNative,
} from './mealPhotoNative';

export interface AlbumRetryItem {
  readonly id: string;
  readonly position: number;
  readonly reason: MealPhotoImportFailure;
}

/** Screen-owned, memory-only authority for the exact failed picker providers. */
export class AlbumRetrySelection {
  private live = true;
  private running = false;

  private constructor(
    private readonly native: MealPhotoNative,
    private remaining: readonly AlbumRetryItem[],
  ) {}

  get items() {
    return this.remaining;
  }

  static from(
    native: MealPhotoNative,
    results: readonly MealPhotoImportResult[],
  ) {
    const items = results.flatMap((result, index) =>
      result.status === 'failed' && result.retryId
        ? [
            {
              id: result.retryId,
              position: result.position ?? index + 1,
              reason: result.reason,
            },
          ]
        : [],
    );
    return items.length ? new AlbumRetrySelection(native, items) : undefined;
  }

  async read(
    ids: readonly string[],
    operation: AlbumImportOperation,
  ): Promise<{ results: MealPhotoImportResult[]; accepted: boolean }> {
    if (!this.live || this.running || !this.native.retryPickedPhotos)
      return { results: [], accepted: false };
    const requested = this.items.filter(item => ids.includes(item.id));
    if (!requested.length) return { results: [], accepted: false };
    this.running = true;
    try {
      const load = () =>
        this.native.retryPickedPhotos!(
          requested.map(item => item.id),
          operation.id,
        );
      const results = await operation.read(this.native, false, load);
      if (
        results.length !== requested.length ||
        !this.live ||
        operation.signal.aborted
      )
        return { results, accepted: false };
      const byId = new Map(
        requested.map((item, index) => [item.id, results[index]!]),
      );
      const prior = this.items;
      const consumed = requested.flatMap((item, index) => {
        const result = results[index];
        return result?.status === 'stored'
          ? [{ retryId: item.id, photoId: result.id }]
          : [];
      });
      const finish = async (cancelled: boolean) => {
        const accepted = consumed
          .filter(
            item =>
              !cancelled || !this.live || operation.acceptedPhoto(item.photoId),
          )
          .map(item => item.retryId);
        if (this.live && cancelled)
          this.remaining = prior.filter(item => !accepted.includes(item.id));
        if (accepted.length)
          await this.native
            .releasePickedPhotos?.(accepted)
            .catch(() => undefined);
      };
      this.remaining = this.items.flatMap(item => {
        const result = byId.get(item.id);
        if (!result) return [item];
        return result.status === 'stored'
          ? []
          : [{ ...item, reason: result.reason }];
      });
      operation.settle(finish);
      return { results, accepted: true };
    } finally {
      this.running = false;
    }
  }

  /** Release only failed originals; the repository owns all successfully stored photos. */
  release() {
    if (!this.live) return;
    this.live = false;
    const ids = this.items.map(item => item.id);
    this.remaining = [];
    if (ids.length)
      this.native.releasePickedPhotos?.(ids).catch(() => undefined);
  }
}
