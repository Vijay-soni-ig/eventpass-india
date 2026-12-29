/** Where an address leads inside the app: to a page of ours, to a file, or out to the browser. */

/** The path of an address that is ours (the app's own, or the website's), else null. */
export function inAppPath(href: string, own: { app: string; site: string }): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  const site = new URL(own.site);
  const ours = href.startsWith(`${own.app}/`) || href === own.app || (url.protocol === "https:" && (url.host === site.host || url.host === `www.${site.host}`));
  return ours ? `${url.pathname || "/"}${url.search}${url.hash}` : null;
}

/** Pages are drawn by the app; the server's own files and answers are not. */
export const isPageOfOurs = (path: string): boolean => {
  const [page] = path.split(/[?#]/);
  return !/^\/(api|uploads|embed)(\/|$)/.test(page) && !/\.[a-z0-9]{2,5}$/i.test(page);
};

/** A web address outside the app; our own server's files too, and those of the website that are not pages. */
export function externalAddress(href: string, site: string): string | null {
  if (!/^https?:/.test(href)) return null;
  const url = new URL(href);
  // The app's own address means nothing outside it.
  return url.hostname === "localhost" ? `${site}${url.pathname}${url.search}${url.hash}` : href;
}
