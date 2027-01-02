// Playing together: what the player needs of a Watch Party's room. The room leads the player through
// `RoomPlayer`, and what the viewer asks for goes to the room instead of to the picture.
import type { ReactNode } from 'react';
import type { components } from '../api/generated/schema';
import type { SegmentKind } from './skip/segments';

/** What names a session to the server as one that waits for its room to begin. */
export type PartyPreparation = components['schemas']['WatchPartyPreparationV3'];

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
  /** The session was prepared for the room, and nothing of it is reported until `begin`. */
  readonly prepared: boolean;
  /** The room knows that this player has begun to play what was prepared. */
  begin(): void;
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
  /**
   * What the viewer asks for. Nothing changes here: the room answers through the `RoomPlayer`.
   * `skipped` is the part of the title that a seek leaps over.
   */
  play(): void;
  pause(): void;
  seek(position: number, skipped?: SegmentKind): void;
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
  /**
   * The room is paused, or waits for somebody. The bar shows this and a press asks for the opposite:
   * the picture can stand for a moment while the room plays, and run while it is paused.
   */
  paused: boolean;
  /** What is waited for, said where the player says that it loads; nothing while nothing is. */
  cue: string | undefined;
  /** What somebody has done, or why a wish was not sent, for as long as it is to be seen. */
  notice: string | undefined;
  /**
   * The room has announced the title but does not play it yet, and shows that over the player: the
   * keys are not the player's then, and nothing of it is to be seen.
   */
  covered: boolean;
  /**
   * What a session has to be started with now, asked at every start: while the title is only announced
   * the server lets nobody play it otherwise.
   */
  preparation(): PartyPreparation | undefined;
  /**
   * The server does not play the file on this TV, for the reason it gives. Nothing when that is no
   * reason to ask for another version, else whether the room goes on with one, which gets a player of
   * its own; until then this one loads.
   */
  replace(reason: string): Promise<boolean> | undefined;
  /** The menu that shows who is there; Left and Right go on from it. */
  people(onSide: (direction: 'left' | 'right') => void): ReactNode;
  /** Called with the first session of a viewing, and again when the viewer continues an ended one. */
  join(player: RoomPlayer): RoomLead;
}
