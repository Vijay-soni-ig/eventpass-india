/**
 * What differs between the website and the Android/iPhone apps. This file is the website's side: nothing special.
 * An app build (see vite.config.ts) puts mobile/web/nativeApp.ts in its place, so none of the app's code is ever
 * downloaded by a website visitor. Both files must offer the same names; `npm run typecheck` in mobile/ checks that.
 */

/** True inside the Android or iPhone app. */
export const inApp: boolean = false;

/** The website's address, for links that people share, print or scan. */
export const siteOrigin = (): string => window.location.origin;

/** Keeps the answers a ticket and its hall map need on the phone, and hands them out when there is no internet. */
export const answerOrSaved = <T>(_path: string, live: () => Promise<T>): Promise<T> => live();
/** When the last answer for this path came from the phone: the time it was saved (ms). Null when it was live. */
export const answerSavedAt = (_path: string): number | null => null;
/** Signed out: the private answers go. */
export const forgetPrivateAnswers = (): void => undefined;
/** These events' hall maps stay on the phone, however many others are looked at. */
export const keepMapsOf = (_paths: string[]): void => undefined;

/** Razorpay's own payment screen for apps. */
export const payInApp = (_options: Record<string, unknown>): Promise<Record<string, string>> => Promise.reject(new Error("Only in the app"));
/** Prints a page made for printing. */
export const printHtml = (_html: string): void => undefined;

/** Which app this is and its version; null on the website. */
export const appInfo = (): Promise<{ platform: "android" | "ios"; version: string } | null> => Promise.resolve(null);

/** Runs before the first screen. */
export const startApp = (): void => undefined;
