import { declareService, type Service } from "#lib/module/service.js";
import { KeyedQueue } from "#lib/runtime/keyed-queue.js";
import {
  type AnimationRenderer,
  renderAnimatedBoard,
} from "#modules/chess/rendering/animate.js";

const MAX_QUEUED_ANIMATIONS = 4;

/**
 * The animated boards being made. Encoding an animated WebP of 120 frames at
 * 1024×1024 takes about 160 MB more at its peak (measured; the RGBA strip of
 * 500 MB it could take is never held whole): encodings run one at a time so
 * concurrent ones cannot exhaust memory, and at most four are taken
 * at once, the one being encoded included, so requests do not pile up past
 * Discord's interaction token. A board makes one
 * animation at a time.
 */
class AnimationsService implements Service {
  private readonly queue = new KeyedQueue();
  private queued = 0;
  private readonly making = new Set<string>();

  /** Encodes in turn, or refuses a fifth while four are taken. */
  readonly render: AnimationRenderer = (...args) => {
    if (this.queued >= MAX_QUEUED_ANIMATIONS) {
      return Promise.reject(new Error("Animation queue is full"));
    }
    this.queued += 1;
    return this.queue
      .run("animate", () => renderAnimatedBoard(...args))
      .finally(() => {
        this.queued -= 1;
      });
  };

  /** True while an animation of this board is being made. */
  isMaking(sessionId: string): boolean {
    return this.making.has(sessionId);
  }

  start(sessionId: string): void {
    this.making.add(sessionId);
  }

  finish(sessionId: string): void {
    this.making.delete(sessionId);
  }
}

export default declareService(new AnimationsService());
