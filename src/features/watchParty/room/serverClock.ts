// How far the server's clock is from this TV's, from the answers to pings.

/** One answer: the server's clock was read somewhere within the round trip, so the offset is off by half of it at most. */
interface Sample {
  offset: number;
  roundTrip: number;
}

const KEPT = 8;
/** What whole milliseconds and the drift of two clocks can add to that. */
const TOLERANCE_MS = 50;

const agree = (a: Sample, b: Sample) =>
  Math.abs(a.offset - b.offset) <= (a.roundTrip + b.roundTrip) / 2 + TOLERANCE_MS;

export function serverClock() {
  let samples: Sample[] = [];
  /** Takes the three times in milliseconds and gives what to add to this TV's time, by the quickest recent answer. */
  return (sent: number, server: number, received: number) => {
    const sample = { offset: server - (sent + received) / 2, roundTrip: received - sent };
    // No number, or this TV's clock was set back while the answer was under way.
    if (!(sample.roundTrip >= 0) || Number.isNaN(server)) return undefined;
    // Samples that cannot be true beside the newest one are from before a clock was set.
    samples = [...samples.filter((old) => agree(old, sample)), sample].slice(-KEPT);
    return samples.reduce((best, next) => (next.roundTrip <= best.roundTrip ? next : best)).offset;
  };
}
