import base from "./playwright.config";

/**
 * The hall map, the seat map and the view from a seat in Firefox and Safari's engine (WebKit): the "hall-map-browsers" job.
 * Firefox without a window reports no WebGL on a machine without a graphics card, and the page then rightly offers no
 * 3D hall. In a window (xvfb in CI) it draws with software graphics, so its 3D hall is tested too.
 */
export default {
  ...base,
  testMatch: ["hall-with-exhibitors.spec.ts", "event-seat-picker.spec.ts", "seat-view-zoom.spec.ts", "seat-change-and-friends.spec.ts"],
  projects: [
    {
      name: "firefox",
      use: {
        browserName: "firefox" as const,
        headless: false,
        launchOptions: { firefoxUserPrefs: { "webgl.force-enabled": true, "webgl.disabled": false } },
      },
    },
    { name: "webkit", use: { browserName: "webkit" as const } },
  ],
};
