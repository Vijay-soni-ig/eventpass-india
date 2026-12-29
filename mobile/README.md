# The phone apps

The Android and iPhone apps are the website, built into an app. The pages are in the app itself, so it opens without
internet; tickets, their QR codes and the hall maps of coming events are kept on the phone.

| Where | What |
| --- | --- |
| `../src` | The pages. The same code as the website. |
| `web/` | What the app does differently (kept answers, links, sharing, payment, printing). It replaces `src/lib/nativeApp.ts` in the app build. |
| `android/`, `ios/` | The two phone projects. Our own native code: `AppToolsPlugin` (payment screen, printing). |

Not in the app on purpose: buying a plan, add-on or promotion (store rules), Google login (Google does not allow it inside
an app's page), analytics and its cookie notice, and phone alerts (they need a Firebase and an Apple key).

## Build

Needs Node 24. Android also needs Java 21 and Android SDK 37; the iPhone app needs a Mac with the Xcode that Capacitor 9 asks for.

```bash
# in the main folder: the pages
VITE_API_URL=https://api.exhibittix.com VITE_SITE_URL=https://exhibittix.com npm run build:app
# in mobile/
npm ci && npx cap sync
cd android && ./gradlew assembleDebug      # a file to try on your own phone
npx cap open ios                           # on a Mac
```

The version people see is `version` in `mobile/package.json` (Android) and `MARKETING_VERSION` in Xcode (iPhone): keep them
the same. Every upload to a store needs a higher build number: `APP_BUILD_NUMBER=12 ./gradlew bundleRelease`.

## Put it in the stores

1. Make the upload key once and keep it, with its password, somewhere safe and outside this repository:
   `keytool -genkeypair -v -keystore upload.jks -alias upload -keyalg RSA -keysize 4096 -validity 10000`
2. Android: set `ANDROID_KEYSTORE_FILE`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, run
   `./gradlew bundleRelease` and upload `app/build/outputs/bundle/release/app-release.aab` in Play Console.
3. iPhone: choose the team in Xcode, then Product > Archive > Distribute.
4. Links to exhibittix.com open in the app only after the website says so:
   - Android: `/.well-known/assetlinks.json` with the app's signing fingerprint (Play Console > App signing).
   - iPhone: `/.well-known/apple-app-site-association` with the team ID, and Associated Domains `applinks:exhibittix.com` in Xcode.
5. After a change that old apps cannot work with, set `APP_MIN_VERSION_ANDROID` / `_IOS` and the store links on the server:
   older apps then ask for the update.

## Check before each release

Open a ticket in flight mode; pay with a Razorpay test key and also close the payment screen halfway; scan a QR code;
print a badge; share a ticket; open a link to an event.
