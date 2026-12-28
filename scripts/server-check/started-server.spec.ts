import { randomUUID } from "node:crypto";
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";

/** What only shows on a started server: its own addresses, the site's security rules, the bucket and the virus scanner. */

const API = process.env.E2E_API_URL ?? "https://api.localhost";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

async function exhibitor(request: APIRequestContext) {
  const response = await request.post(`${API}/api/auth/signup`, {
    data: { acceptedTerms: true, email: `server-check-${randomUUID()}@example.com`, password: "ServerCheck#2026", fullName: "Server Check", userType: "exhibitor", companyName: "Server Check Exhibits" },
  });
  expect(response.status(), await response.text()).toBe(201);
  const { token } = (await response.json()) as { token: string };
  return { Authorization: `Bearer ${token}` };
}

/** Everything the site's own rules refused on this page. */
async function watchRefusals(page: Page) {
  const refused: string[] = [];
  page.on("console", (message) => {
    if (/Content Security Policy|Permissions policy/i.test(message.text())) refused.push(message.text());
  });
  return refused;
}

/** A PDF that carries the harmless test file every virus scanner reports. Put together here, so this file is not reported. */
function pdfWithTestVirus() {
  const eicar = ["X5O!P%@AP[4", "\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-", "ANTIVIRUS-TEST-FILE", "!$H+H*"].join("");
  return Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Type /EmbeddedFile /Length ${eicar.length} >>\nstream\n${eicar}\nendstream\nendobj\n2 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 2 0 R >>\n%%EOF\n`, "latin1");
}

test("the public pages open and the site's own rules refuse nothing on them", async ({ page }) => {
  const refused = await watchRefusals(page);
  const failed: string[] = [];
  page.on("response", (response) => { if (response.status() >= 500) failed.push(`${response.status()} ${response.url()}`); });
  for (const path of ["/", "/events", "/find-organizers", "/pricing", "/contact", "/login", "/signup"]) {
    const response = await page.goto(path);
    expect(response!.status(), path).toBe(200);
    await expect(page.locator("h1, h2").first(), path).toBeVisible();
    await page.waitForLoadState("networkidle");
  }
  expect(refused).toEqual([]);
  expect(failed).toEqual([]);
});

test("the payment window, the camera and a PDF preview are allowed", async ({ page }) => {
  const refused = await watchRefusals(page);
  // Stand-ins for Razorpay's script and window. The site's rules are applied by the browser before these answer.
  await page.route("https://checkout.razorpay.com/**", (route) => route.fulfill({ contentType: "application/javascript", body: "window.Razorpay = function () {};" }));
  await page.route("https://api.razorpay.com/**", (route) => route.fulfill({ contentType: "text/html", body: "<p id=paid>Payment window</p>" }));
  await page.goto("/login");

  const script = await page.evaluate(() => new Promise<string>((resolve) => {
    const tag = document.createElement("script");
    tag.src = "https://checkout.razorpay.com/v1/checkout.js";
    tag.onload = () => resolve("loaded");
    tag.onerror = () => resolve("refused");
    document.head.append(tag);
  }));
  expect(script).toBe("loaded");

  await page.evaluate(() => {
    const frame = document.createElement("iframe");
    frame.name = "payment-window";
    frame.src = "https://api.razorpay.com/v1/checkout/public";
    document.body.append(frame);
  });
  await expect(page.frameLocator("iframe[name=payment-window]").locator("#paid")).toHaveText("Payment window");

  await page.evaluate(() => {
    const frame = document.createElement("iframe");
    frame.name = "document-preview";
    frame.src = URL.createObjectURL(new Blob(["<p id=doc>Document</p>"], { type: "text/html" }));
    document.body.append(frame);
  });
  await expect(page.frameLocator("iframe[name=document-preview]").locator("#doc")).toHaveText("Document");

  const camera = await page.evaluate(() => navigator.mediaDevices.getUserMedia({ video: true }).then((stream) => {
    stream.getTracks().forEach((track) => track.stop());
    return "on";
  }, (error: Error) => error.name));
  expect(camera).toBe("on");
  expect(refused).toEqual([]);
});

test("an uploaded picture is scanned, kept in the bucket and shown on the site", async ({ page, request }) => {
  const headers = await exhibitor(request);
  const upload = await request.post(`${API}/api/business/logo`, { headers, multipart: { logo: { name: "logo.png", mimeType: "image/png", buffer: PNG } } });
  expect(upload.ok(), await upload.text()).toBeTruthy();
  const { business } = (await (await request.get(`${API}/api/business`, { headers })).json()) as { business: { logoUrl: string } };
  expect(business.logoUrl).toMatch(new RegExp(`^${API}/api/storage/public/business-logos/`));
  const stored = await request.get(business.logoUrl);
  expect(stored.status()).toBe(200);
  expect((await stored.body()).equals(PNG)).toBe(true);

  await page.goto("/login");
  const width = await page.evaluate((src) => new Promise<number>((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image.naturalWidth);
    image.onerror = () => resolve(0);
    image.src = src;
  }), business.logoUrl);
  expect(width, "the site shows a picture that the API serves from its own address").toBe(1);

  // Posters and postcards draw the logo on a canvas and save it, which needs the API to allow this site.
  const saved = await page.evaluate((src) => new Promise<string>((resolve) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.getContext("2d")!.drawImage(image, 0, 0);
      try { resolve(canvas.toDataURL("image/png").slice(0, 14)); } catch (error) { resolve(String(error)); }
    };
    image.onerror = () => resolve("refused");
    image.src = src;
  }), business.logoUrl);
  expect(saved).toBe("data:image/png");
});

test("a private document is only for its owner, and a file with a virus is refused", async ({ request }) => {
  const headers = await exhibitor(request);
  const clean = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n", "latin1");
  const send = (name: string, buffer: Buffer) => request.post(`${API}/api/documents`, { headers, multipart: { name, file: { name: `${name}.pdf`, mimeType: "application/pdf", buffer } } });

  const kept = await send("price-list", clean);
  expect(kept.status(), await kept.text()).toBe(201);
  const { document } = (await kept.json()) as { document: { fileUrl: string } };
  const address = new URL(document.fileUrl, API).toString();
  expect((await request.get(address)).status(), "not without signing in").toBe(401);
  const own = await request.get(address, { headers });
  expect(own.status()).toBe(200);
  expect((await own.body()).equals(clean)).toBe(true);

  const infected = await send("infected", pdfWithTestVirus());
  expect(infected.status(), await infected.text()).toBe(422);
});
