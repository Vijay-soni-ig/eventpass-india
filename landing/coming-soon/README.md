# ExhibitTix holding page

A single static page (HTML, CSS and a few lines of JS, no build step) for `exhibittix.com` until the app is live.

## Publish
Upload the whole folder contents to the web root of whatever currently serves `exhibittix.com` (Lovable, Vercel, Netlify, S3/Cloudflare Pages, nginx). `index.html` must be at `/`.

## The waitlist form needs the API
It posts to `https://api.exhibittix.com/api/public/early-access` (change the `exhibittix-api` meta tag in `index.html` if the API lives elsewhere).
- The API must be deployed with the `early_access_signups` migration applied.
- `CORS_ORIGINS` must include `https://exhibittix.com` (and `https://www.exhibittix.com`).
- Until the API is up, the form shows a friendly "could not reach the server" message and nothing is lost on the server side because nothing is sent.

## Reading signups
Super Admin only: `GET /api/platform/early-access?role=organizer&page=1&limit=50` returns rows plus counts by role.
Duplicates: one row per email; submitting again updates the role/city.
Protection: 8 signups per IP per hour, a hidden honeypot field, strict validation, explicit consent tick.

## Pages
index, pricing, terms, privacy, refund-policy, grievance, contact (all `.html`, linked with relative links so the folder works from any location, including opened from disk). `site.css` is shared by every page except the home page, which is self-contained. Legal text was ported from the app on 8 Dec 2026; if the app's policy pages change, update these too. The contact form posts to `/api/public/contact-requests`.

## Footer and policy links
The footer shows the business address, phone and email and links to every page above.

## Pictures
The page deliberately uses brand artwork only. Screenshots from test data would show fixture events, so add real product screenshots once real events exist.
