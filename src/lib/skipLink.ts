/**
 * The "Skip to main content" link in index.html points at #root, which still holds the header and navigation.
 * This moves focus to the page's own <main> instead, so the next Tab lands inside the page content.
 */
export function focusMainContent(doc: Document = document): boolean {
  const main = doc.querySelector<HTMLElement>("main");
  if (!main) return false;
  if (!main.hasAttribute("tabindex")) main.setAttribute("tabindex", "-1");
  main.focus();
  main.scrollIntoView({ block: "start" });
  return true;
}

export function installSkipLink(doc: Document = document) {
  doc.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target.closest("a.skip-link") : null;
    if (!target) return;
    if (focusMainContent(doc)) event.preventDefault();
  });
}
