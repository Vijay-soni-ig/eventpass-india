/** A request to open a stall (or show another place on its plan); `token` makes asking for the same one again count. */
export interface FocusRequest {
  stallId: string;
  token: number;
  /** Asked for with the keyboard, which then moves on to the details. */
  byKeyboard?: boolean;
}

const answered = new WeakSet<FocusRequest>();

/**
 * True the first time a request is asked about. A map starts anew whenever its hall is opened, and the page above it
 * still holds the last request by then: without this, going back to a hall would open that stall again.
 */
export function answerOnce(request: FocusRequest): boolean {
  if (answered.has(request)) return false;
  answered.add(request);
  return true;
}
