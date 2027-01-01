// Playing together: what the player needs of a Watch Party's room. The room leads the player through
// `RoomPlayer`, and what the viewer asks for goes to the room instead of to the picture.

/** The player as a room leads it. All positions are seconds of the title. */
export interface RoomPlayer {
  readonly position: number;
  /** What was asked for last, also while a stream loads. */
  readonly paused: boolean;
  /** Has played to its end; the playback stops there at once. */
  readonly ended: boolean;
  /** From the call of `seek` until the player has landed, the load of a new stream included. */
  readonly seeking: boolean;
  /** Has media to play on; not while a new stream is on its way. */
  readonly hasMedia: boolean;
  /** Infinity while it is not known. */
  readonly duration: number;
  readonly delivery: 'direct' | 'hls';
  /** Whether a seek there gets by without a new stream. */
  canReach(position: number): boolean;
  /** Does nothing while the app is in the background. */
  play(): void;
  pause(): void;
  /** Leaves the player playing or paused as it was, also over a new stream. */
  seek(position: number): void;
}

/** What the room does for a player it leads. */
export interface RoomLead {
  /** The player has a playback session, its first or a new one. */
  attach(sessionId: string): void;
  /** What the viewer asks for. Nothing changes here: the room answers through the `RoomPlayer`. */
  play(): void;
  pause(): void;
  seek(position: number): void;
  /** Where the viewer's last seek wants to go, until the room goes there or lets it go. */
  readonly seekTarget: number | undefined;
  /** The player is gone. */
  stop(): void;
}

/** The room a title is played in. */
export interface PlayerRoom {
  /** The file everybody plays; no other version takes its place. */
  fileId: string;
  /** Where the title starts, in seconds. The player waits there, paused, until the room plays. */
  position: number;
  /** The viewer may seek for the room: only then is an intro or a recap offered to be skipped. */
  canSeek: boolean;
  /** Called with the first session of a viewing, and again when the viewer continues an ended one. */
  join(player: RoomPlayer): RoomLead;
}
