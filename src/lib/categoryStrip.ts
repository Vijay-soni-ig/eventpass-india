/** Pages where the visitor is doing a task (signing in, paying, managing their account): no browsing strip there. */
const TASK_PAGE = /^\/(auth|forgot-password|reset-password|account|my-tickets|notifications)(\/|$)|^\/event\/[^/]+\/(tickets|register)\/?$/;

/** How many categories the strip shows before "More categories"; the rest are one tap away on the events list. */
export const STRIP_CATEGORY_LIMIT = 10;

export function showsCategoryStrip(pathname: string): boolean {
  return !TASK_PAGE.test(pathname);
}
