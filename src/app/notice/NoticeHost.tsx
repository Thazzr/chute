/** One short status line. An object, so that the same text said twice is two notices. */
export interface Notice {
  text: string;
}

/** Draws the notice over whatever is on screen. It is no control: the focus stays where it is. */
export function NoticeHost({ notice }: { notice: Notice | null }) {
  if (!notice) return null;
  return (
    <p className="notice" role="status" data-testid="notice">
      {notice.text}
    </p>
  );
}
