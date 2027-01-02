/** Whether an unknown value (a parsed answer, a stored document) is an object with keys, not an array. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
