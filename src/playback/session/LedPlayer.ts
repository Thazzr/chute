// The player of a viewer who watches in a room: the room leads it past everything a viewer asks for,
// straight to the engine and the replanner, and is told of every playback session.
import { isHlsStream, type PlayerEngine } from '../engine/PlayerEngine';
import type { PlayerRoom, RoomLead, RoomPlayer } from '../room';
import type { Replanner } from './replan';
import type { Load, Plan, PlayerReading } from './types';

export interface LedPlayerDeps {
  join: PlayerRoom['join'];
  engine(): PlayerEngine | null;
  /** The current load. */
  load(): Load;
  plan(): Plan | null;
  reading(): PlayerReading | null;
  replanner: Pick<Replanner, 'due' | 'seekTarget' | 'canReach' | 'seekTo'>;
  /** `paused` has changed: a load that has not begun to play follows it. */
  onPaused(): void;
}

export class LedPlayer implements RoomPlayer {
  /** The room, while there is a session. */
  lead: RoomLead | null = null;
  prepared = false;
  private asked = true;

  constructor(private readonly deps: LedPlayerDeps) {}

  /** The title has a new playback session. */
  attach(sessionId: string): void {
    this.lead ??= this.deps.join(this);
    this.lead.attach(sessionId);
  }

  /** The playback is over. One the viewer continues waits for the room again. */
  leave(): void {
    this.lead?.stop();
    this.lead = null;
    this.asked = true;
  }

  /** Whatever loads from now on stays paused until the room plays. */
  hold(): void {
    this.setPaused(true);
  }

  private setPaused(paused: boolean): void {
    if (this.asked === paused) return;
    this.asked = paused;
    this.deps.onPaused();
  }

  begin(): void {
    this.prepared = false;
  }

  get position(): number {
    return this.deps.reading()?.position ?? 0;
  }

  get paused(): boolean {
    return this.asked;
  }

  get ended(): boolean {
    return this.deps.engine()?.ended === true;
  }

  get seeking(): boolean {
    return (
      this.deps.replanner.seekTarget() !== null ||
      this.deps.engine()?.seeking === true ||
      // A new load has landed once it has media at its start.
      (!this.deps.load().hasPlayed && !this.hasMedia)
    );
  }

  get hasMedia(): boolean {
    return this.deps.replanner.due && this.deps.engine()?.hasFutureData === true;
  }

  get duration(): number {
    return this.deps.plan()?.source.duration_seconds ?? Infinity;
  }

  get delivery(): 'direct' | 'hls' {
    const plan = this.deps.plan();
    return plan && isHlsStream(plan.stream) ? 'hls' : 'direct';
  }

  canReach(position: number): boolean {
    return this.deps.replanner.canReach(position);
  }

  play(): void {
    if (document.visibilityState === 'hidden') return;
    this.setPaused(false);
    this.playLoaded();
  }

  /**
   * Plays a load that can be played. One that has not shown its metadata starts by itself then, as
   * every other start does, and is asked here again: the screen may have heard of it too late.
   */
  playLoaded(): void {
    if (!this.asked && this.deps.load().metadataShown) void this.deps.engine()?.play();
  }

  pause(): void {
    this.hold();
    this.deps.engine()?.pause();
  }

  seek(position: number): void {
    void this.deps.replanner.seekTo(position);
  }
}
