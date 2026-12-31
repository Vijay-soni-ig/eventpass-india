/** Pages where the visitor is doing a task (signing in, paying, managing their account): no browsing strip there. */
const TASK_PAGE = /^\/(auth|forgot-password|reset-password|account|my-tickets|notifications)(\/|$)|^\/event\/[^/]+\/(tickets|register)\/?$/;

export function showsCategoryStrip(pathname: string): boolean {
  return !TASK_PAGE.test(pathname);
}
