# Wallet passes

Ticket holders can add an event ticket to **Google Wallet** from their ticket page (`/my-tickets/<id>`). The pass shows the event, date, venue, ticket type, seat and the ticket's own QR code, so it opens the door like the PDF ticket does.

Apple Wallet is not built yet. It needs an Apple Developer account (pass type ID and signing certificate) and a pass-signing package. It is planned as a separate change.

## How it behaves

- The feature is **off** until the three settings below are present. While it is off, the button is hidden and `GET /api/event-tickets/:id/google-wallet` answers 503.
- The button only shows when the ticket has a usable QR code (the same rule as the PDF), so cancelled, refunded and past tickets never offer it.
- The link is a signed "save to wallet" link (a JWT signed with the service account key). Google creates the event's pass class on the first save. Nothing is stored on our side.
- **Transfers:** the pass carries the same QR payload as the ticket. When a ticket is transferred, its code changes, so the old holder's pass stops opening the door. The new holder adds their own pass.
- **Changes to the event** (new date or venue) are not pushed to passes that were already saved. The QR code still works. Pushing updates needs the Wallet REST API and can be added later.

## Setting it up

1. Sign in to the [Google Pay & Wallet Console](https://pay.google.com/business/console) with the company's Google account and open **Google Wallet API**. Note the **Issuer ID**.
2. In [Google Cloud Console](https://console.cloud.google.com), pick or create a project, enable the **Google Wallet API**, then create a **service account** and download a **JSON key** for it.
3. Back in the Wallet console, under **Users**, invite the service account's email with the **Developer** role.
4. Set these on the API server (never in the frontend):

   | Setting | Value |
   | --- | --- |
   | `GOOGLE_WALLET_ISSUER_ID` | The Issuer ID from step 1 |
   | `GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL` | `client_email` from the JSON key |
   | `GOOGLE_WALLET_PRIVATE_KEY` | `private_key` from the JSON key. Pasting it on one line with literal `\n` is fine. |

   `APP_BASE_URL` must be the site's real address (for example `https://exhibittix.com`). Google only accepts a save link clicked on that site.
5. Restart the API. Open one of your own upcoming tickets and choose **Add to Google Wallet**.

### Before real customers use it

A new issuer is in **demo mode**: only accounts listed as testers in the Wallet console can save passes. To open it to everyone, ask for publishing access in the Wallet console. Google reviews the pass design and the button. Their brand rules ask for the official "Add to Google Wallet" button artwork. Swap the text button in `src/pages/EventTicketDetail.tsx` for it as part of that request.

## Code

- `server/src/lib/googleWallet.ts`: settings (`googleWalletConfigFromEnv`) and the signed link (`googleWalletSaveUrl`)
- `server/src/routes/eventTicketsIssued.ts`: `GET /api/event-tickets/:id/google-wallet`, and `googleWalletAvailable` on the ticket
- `server/tests/googleWallet.test.ts`
