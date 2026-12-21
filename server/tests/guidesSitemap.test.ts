import assert from "node:assert/strict";
import test from "node:test";

import { GUIDES } from "../../src/content/guides";
import { getDefaultRobots } from "../../src/lib/seo";
import { PUBLISHED_GUIDE_SLUGS } from "../src/lib/publishedGuides";
import { guideSitemapPaths } from "../src/routes/sitemap";

test("the sitemap guide list matches the guides marked published in the web app", () => {
  const published = GUIDES.filter((g) => g.status === "published").map((g) => g.slug).sort();
  assert.deepEqual([...PUBLISHED_GUIDE_SLUGS].sort(), published);
});

test("draft guides never reach the sitemap", () => {
  const paths = guideSitemapPaths();
  for (const g of GUIDES.filter((x) => x.status === "draft")) {
    assert.ok(!paths.includes(`/guides/${g.slug}`), `${g.slug} is a draft`);
  }
});

test("no published guides means no guide URLs at all; some means the list page plus each guide", () => {
  assert.deepEqual(guideSitemapPaths([]), []);
  assert.deepEqual(guideSitemapPaths(["a", "b"]), ["/guides", "/guides/a", "/guides/b"]);
});

test("guide pages are indexable by default robots policy", () => {
  assert.equal(getDefaultRobots("/guides"), "index,follow");
  assert.equal(getDefaultRobots("/guides/how-to-run-a-trade-show-in-india"), "index,follow");
  assert.equal(getDefaultRobots("/guides/a/b"), "noindex,nofollow");
});
