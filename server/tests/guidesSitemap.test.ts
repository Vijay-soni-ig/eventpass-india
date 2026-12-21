import assert from "node:assert/strict";
import test from "node:test";

import { GUIDES } from "../../src/content/guides";
import { getDefaultRobots } from "../../src/lib/seo";
import { HELP_ARTICLES } from "../../src/content/help";
import { CASE_STUDIES } from "../../src/content/caseStudies";
import { PUBLISHED_CASE_STUDY_SLUGS } from "../src/lib/publishedCaseStudies";
import { PUBLISHED_GUIDE_SLUGS } from "../src/lib/publishedGuides";
import { PUBLISHED_HELP_SLUGS } from "../src/lib/publishedHelp";
import { caseStudySitemapPaths, guideSitemapPaths } from "../src/routes/sitemap";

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

test("the sitemap help list matches the help articles in the web app", () => {
  assert.deepEqual([...PUBLISHED_HELP_SLUGS].sort(), HELP_ARTICLES.map((a) => a.slug).sort());
  assert.equal(getDefaultRobots("/help/create-and-publish-an-event"), "index,follow");
});

test("the sitemap case study list matches the studies marked published, and drafts stay out", () => {
  const published = CASE_STUDIES.filter((c) => c.status === "published").map((c) => c.slug).sort();
  assert.deepEqual([...PUBLISHED_CASE_STUDY_SLUGS].sort(), published);
  assert.deepEqual(caseStudySitemapPaths([]), []);
  assert.deepEqual(caseStudySitemapPaths(["a"]), ["/case-studies", "/case-studies/a"]);
  assert.equal(getDefaultRobots("/case-studies/a"), "index,follow");
  assert.equal(getDefaultRobots("/integrations"), "index,follow");
});
