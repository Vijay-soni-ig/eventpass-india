/** The app's side of src/lib/nativeApp.ts: same names, with the phone behind them. See that file for what each is for. */
import { App } from "@capacitor/app";
import { Clipboard } from "@capacitor/clipboard";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { getToken, isUnreachable } from "@/lib/apiClient";
import { createSavedAnswers, type Disk } from "./savedAnswers";
import { externalAddress, inAppPath, isPageOfOurs } from "./links";

/** Our own native code: android/.../AppToolsPlugin.java and ios/App/App/AppToolsPlugin.swift. */
interface AppTools {
  /** Razorpay's payment screen. Rejects when the person closes it or the payment fails. */
  pay(input: { options: Record<string, unknown> }): Promise<Record<string, string>>;
  /** Prints the page on screen, or `html` when given. */
  print(input: { html?: string; name: string }): Promise<void>;
}
const AppTools = registerPlugin<AppTools>("AppTools");

const SITE = import.meta.env.VITE_SITE_URL as string;
const FOLDER = "saved-answers";
const DIRECTORY = Directory.LibraryNoCloud;

const disk: Disk = {
  read: async (name) => {
    try {
      const { data } = await Filesystem.readFile({ path: `${FOLDER}/${name}`, directory: DIRECTORY, encoding: Encoding.UTF8 });
      return typeof data === "string" ? data : null;
    } catch {
      return null;
    }
  },
  write: async (name, text) => {
    await Filesystem.writeFile({ path: `${FOLDER}/${name}`, directory: DIRECTORY, encoding: Encoding.UTF8, data: text, recursive: true });
  },
  remove: async (name) => {
    await Filesystem.deleteFile({ path: `${FOLDER}/${name}`, directory: DIRECTORY }).catch(() => undefined);
  },
  list: async () => {
    try {
      return (await Filesystem.readdir({ path: FOLDER, directory: DIRECTORY })).files.map((file) => file.name);
    } catch {
      return [];
    }
  },
};

const toDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the file"));
    reader.readAsDataURL(blob);
  });

/** A plan's background picture goes into the saved plan itself: without internet its address leads nowhere. */
async function withPictures(path: string, body: unknown): Promise<unknown> {
  if (!path.endsWith("/floor-plans")) return body;
  const answer = body as { floorPlans?: Array<{ backgroundUrl: string | null }> };
  if (!Array.isArray(answer.floorPlans)) return body;
  const floorPlans = await Promise.all(answer.floorPlans.map(async (plan) => {
    if (!plan.backgroundUrl) return plan;
    try {
      const response = await fetch(plan.backgroundUrl);
      return response.ok ? { ...plan, backgroundUrl: await toDataUrl(await response.blob()) } : plan;
    } catch {
      return plan;
    }
  }));
  return { ...answer, floorPlans };
}

const saved = createSavedAnswers({ disk, who: getToken, unreachable: isUnreachable, prepare: withPictures });

export const inApp: boolean = true;
export const siteOrigin = (): string => SITE;
export const answerOrSaved = <T>(path: string, live: () => Promise<T>): Promise<T> => saved.answerOrSaved(path, live);
export const answerSavedAt = (path: string): number | null => saved.answerSavedAt(path);
export const forgetPrivateAnswers = (): void => void saved.forgetPrivate();
export const keepMapsOf = (paths: string[]): void => saved.keepMapsOf(paths);
export const payInApp = (options: Record<string, unknown>): Promise<Record<string, string>> => AppTools.pay({ options });
export const printHtml = (html: string): void => void AppTools.print({ html, name: "ExhibitTix" });

export const appInfo = async (): Promise<{ platform: "android" | "ios"; version: string } | null> => {
  const { version } = await App.getInfo();
  return { platform: Capacitor.getPlatform() === "ios" ? "ios" : "android", version };
};

/** An app has no downloads folder of the browser: the file goes to the phone's own "share or save" sheet. */
async function giveFile(url: string, name: string): Promise<void> {
  // Fetched before anything else: the page often lets go of a blob address right after the click.
  const blob = await (await fetch(url)).blob();
  const data = (await toDataUrl(blob)).split(",")[1] ?? "";
  const safe = name.replace(/[\\/:*?"<>|\p{Cc}]/gu, "-") || "file";
  const { uri } = await Filesystem.writeFile({ path: `shared/${safe}`, directory: Directory.Cache, data, recursive: true });
  await Share.share({ title: safe, files: [uri] }).catch(() => undefined);
}

/** Goes to one of our pages without starting the app again; the router listens to this event. */
function goTo(path: string): void {
  window.history.pushState(null, "", path);
  window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
}

/** Opens an address the way an app should. False when the page may handle it itself. */
function open(href: string, options: { newTab: boolean; download: string | null }): boolean {
  if (/^(blob|data):/.test(href)) {
    void giveFile(href, options.download || "ExhibitTix").catch(() => undefined);
    return true;
  }
  const path = inAppPath(href, { app: window.location.origin, site: SITE });
  if (path !== null && options.download === null && isPageOfOurs(path)) {
    // A plain link to a page: the router already takes care of it.
    if (!options.newTab && href.startsWith(window.location.origin)) return false;
    goTo(path);
    return true;
  }
  if (path !== null && options.download !== null) {
    void giveFile(href, options.download || path.split("/").pop() || "file").catch(() => undefined);
    return true;
  }
  const outside = externalAddress(href, SITE);
  if (outside) {
    // Leaving the app's own address makes Capacitor hand it to the phone, which picks the right app (Maps, WhatsApp, the browser).
    window.location.href = outside;
    return true;
  }
  // tel:, mailto:, whatsapp: and the like: the phone knows the right app.
  return false;
}

function fitWebPagesToTheApp(): void {
  const handle = (link: HTMLAnchorElement): boolean =>
    !!link.href && open(link.href, { newTab: link.target === "_blank", download: link.hasAttribute("download") ? link.download : null });

  document.addEventListener("click", (event) => {
    const link = event.target instanceof Element ? event.target.closest("a") : null;
    if (!link || event.defaultPrevented || !(link instanceof HTMLAnchorElement)) return;
    if (handle(link)) event.preventDefault();
  });
  // Code that makes a link and clicks it, without putting it in the page.
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    if (this.isConnected || !handle(this)) click.call(this);
  };
  window.open = (url) => {
    const href = url ? new URL(url, window.location.href).href : "";
    if (href && href !== "about:blank" && !open(href, { newTab: true, download: null })) window.location.href = href;
    return null;
  };
  window.print = () => void AppTools.print({ name: document.title }).catch(() => undefined);

  if (!navigator.share) {
    const share = async (data?: ShareData) => {
      await Share.share({ title: data?.title, text: data?.text, url: data?.url });
    };
    Object.defineProperty(navigator, "share", { value: share, configurable: true });
  }
  // The iPhone app's own address does not count as a secure page there, and these two are only offered to secure pages.
  if (!navigator.clipboard) {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: (text: string) => Clipboard.write({ string: text }) }, configurable: true });
  }
  if (!crypto.randomUUID) {
    const uuid = () => {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` as const;
    };
    Object.defineProperty(crypto, "randomUUID", { value: uuid, configurable: true });
  }
}

export const startApp = (): void => {
  fitWebPagesToTheApp();
  // The phone's back button goes back a page, and from the first page to the home screen.
  void App.addListener("backButton", ({ canGoBack }) => (canGoBack ? window.history.back() : void App.minimizeApp()));
  // A link to our website that the phone opened in the app.
  void App.addListener("appUrlOpen", ({ url }) => {
    const path = inAppPath(url, { app: window.location.origin, site: SITE });
    if (path !== null && isPageOfOurs(path)) goTo(path);
  });
};
