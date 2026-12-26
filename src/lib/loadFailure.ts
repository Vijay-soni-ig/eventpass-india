/** A part of the app could not be downloaded (each browser words it differently), rather than breaking on its own. */
export function isLoadFailure(error: unknown): boolean {
  const message = error instanceof Error ? error.message : "";
  return /dynamically imported module|importing a module script failed|unable to preload|failed to fetch/i.test(message) || !navigator.onLine;
}
