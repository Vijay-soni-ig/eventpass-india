/**
 * The one palette for stall availability on every floor-plan view (public map, stall picker,
 * organizer preview). Colours come from the status tokens so they follow the brand and dark mode.
 * Presentation only: availability itself is always decided by the server.
 */
export const STALL_STATUS_CLASSES = {
  available: "bg-success/20 border-success hover:bg-success/30",
  reserved: "bg-warning/20 border-warning hover:bg-warning/30",
  sold: "bg-destructive/20 border-destructive/50 cursor-not-allowed opacity-60",
} as const;

/** The visitor's hall map shows who is where, not availability: a stall has an exhibitor or it is empty. */
export const VISITOR_STALL_CLASSES = {
  occupied: "border-primary/40 bg-primary/10",
  empty: "border-dashed border-border bg-card",
} as const;

/** Legend swatches: slightly stronger fill than the stall tiles. */
export const STALL_LEGEND_SWATCH = {
  available: "bg-success/40 border-success",
  reserved: "bg-warning/40 border-warning",
  sold: "bg-destructive/40 border-destructive/50",
} as const;

/** Static fills for the organizer editor, which has no hover or disabled treatment. */
export const STALL_STATUS_FILL = {
  available: "bg-success/20 border-success",
  reserved: "bg-warning/20 border-warning",
  sold: "bg-destructive/20 border-destructive/50",
} as const;
