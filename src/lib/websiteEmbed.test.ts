import { expect, test } from "vitest";
import { embedCode } from "./websiteEmbed";

test("the code shows the chosen part of the event, and a title can not break out of it", () => {
  const code = embedCode({ origin: "https://x.example", eventId: "e1", view: "stalls", title: `A "big" <script> & more` });
  expect(code).toContain('src="https://x.example/embed/event/e1?show=stalls"');
  expect(code).toContain('title="Stalls: A &quot;big&quot; &lt;script&gt; &amp; more"');
  expect(code).toContain('src="https://x.example/embed/resize.js"');
});
