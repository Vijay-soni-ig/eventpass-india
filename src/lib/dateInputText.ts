/** What a date or time box shows when nobody is typing in it. */
export const DATE_INPUT_TYPES = new Set(["date", "datetime-local", "time"]);

const PLACEHOLDER: Record<string, string> = { date: "Choose a date", "datetime-local": "Choose date and time", time: "Choose a time" };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const dateInputPlaceholder = (type: string | undefined) => PLACEHOLDER[type ?? "date"] ?? PLACEHOLDER.date;

/** "2027-03-08" to "8 Mar 2027". Read from the text itself, so no time zone can move the day. */
function dayText(value: string) {
  const parts = /^(\d{4,6})-(\d{2})-(\d{2})$/.exec(value);
  const month = parts && MONTHS[Number(parts[2]) - 1];
  return parts && month ? `${Number(parts[3])} ${month} ${Number(parts[1])}` : value;
}

/** "17:30" to "5:30 pm". */
function timeText(value: string) {
  const parts = /^(\d{2}):(\d{2})/.exec(value);
  if (!parts) return value;
  const hour = Number(parts[1]);
  return `${hour % 12 || 12}:${parts[2]} ${hour < 12 ? "am" : "pm"}`;
}

export function formatDateInputValue(type: string | undefined, value: string) {
  if (type === "time") return timeText(value);
  if (type !== "datetime-local") return dayText(value);
  const [day, time] = value.split("T");
  return time ? `${dayText(day)}, ${timeText(time)}` : dayText(day);
}
