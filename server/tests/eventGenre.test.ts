import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

// Genres are sub-categories of an event's category (Music -> Bollywood): organizers pick one,
// visitors filter by it, and the category pickers never list genres as categories.
const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const categoryIds: string[] = [];
const eventIds: string[] = [];
let token: string;
let music: { id: string };
let rock: { id: string };
let jazz: { id: string };
let comedy: { id: string };
let standUp: { id: string };

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const create = async (name: string, parentCategoryId: string | null = null, active = true) => {
    const row = await prisma.eventCategory.create({ data: { name: `${name} ${ts}`, slug: `genre-test-${name.toLowerCase().replace(/\W+/g, "-")}-${ts}`, parentCategoryId, active } });
    categoryIds.push(row.id);
    return row;
  };
  music = await create("Music");
  comedy = await create("Comedy");
  rock = await create("Rock", music.id);
  jazz = await create("Jazz", music.id);
  standUp = await create("Standup", comedy.id);
  await create("Retired", music.id, false);

  const email = `genre-${ts}@example.com`;
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": "event-genre" },
    body: JSON.stringify({ email, password: "TestPassword123!", fullName: "Genre Owner", userType: "exhibitor" }),
  }).then((r) => r.json());
  token = signup.token;
  // Creating an exhibition is how a new account becomes an organizer owner.
  const boot = await fetch(`${baseUrl}/api/exhibitions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ name: `Genre bootstrap ${ts}`, status: "draft", visibility: "public", ticketTypes: [], stalls: [] }),
  });
  assert.equal(boot.status, 201, await boot.clone().text());
});

after(async () => {
  try {
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.eventCategory.deleteMany({ where: { id: { in: categoryIds }, parentCategoryId: { not: null } } });
    await prisma.eventCategory.deleteMany({ where: { id: { in: categoryIds } } });
  } finally {
    await stop();
  }
});

async function api(method: string, path: string, body?: unknown) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: await res.json() };
}

async function createEvent(extra: Record<string, unknown>) {
  const res = await api("POST", "/api/events", { eventType: "CONCERT", title: `Genre event ${ts}`, status: "DRAFT", visibility: "public", ...extra });
  if (res.body?.event?.id) eventIds.push(res.body.event.id);
  return res;
}

test("an event can be created with a genre of its category, and only that", async () => {
  const ok = await createEvent({ categoryId: music.id, genreId: rock.id });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal(ok.body.event.genreId, rock.id);

  const otherCategory = await createEvent({ categoryId: music.id, genreId: standUp.id });
  assert.equal(otherCategory.status, 400);
  assert.match(otherCategory.body.error, /genre/);

  const noCategory = await createEvent({ genreId: rock.id });
  assert.equal(noCategory.status, 400);

  // A genre is never a category on its own.
  const genreAsCategory = await createEvent({ categoryId: rock.id });
  assert.equal(genreAsCategory.status, 400);
});

test("changing the category drops a genre from the old one; a genre can be set or cleared", async () => {
  const created = await createEvent({ categoryId: music.id, genreId: rock.id });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.event.id;

  const sameCategory = await api("PATCH", `/api/events/${id}`, { genreId: jazz.id });
  assert.equal(sameCategory.status, 200, JSON.stringify(sameCategory.body));
  assert.equal(sameCategory.body.event.genreId, jazz.id);

  const moved = await api("PATCH", `/api/events/${id}`, { categoryId: comedy.id });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal(moved.body.event.genreId, null);

  const both = await api("PATCH", `/api/events/${id}`, { categoryId: music.id, genreId: rock.id });
  assert.equal(both.status, 200, JSON.stringify(both.body));
  assert.equal(both.body.event.genreId, rock.id);

  const wrong = await api("PATCH", `/api/events/${id}`, { genreId: standUp.id });
  assert.equal(wrong.status, 400);

  const cleared = await api("PATCH", `/api/events/${id}`, { genreId: null });
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
  assert.equal(cleared.body.event.genreId, null);
});

test("the organizer category picker lists top-level categories, and genres on request", async () => {
  const top = await api("GET", `/api/event-categories?search=${ts}&limit=100`);
  assert.equal(top.status, 200);
  const topIds = top.body.categories.map((c: { id: string }) => c.id);
  assert.ok(topIds.includes(music.id));
  assert.ok(!topIds.includes(rock.id));

  const genres = await api("GET", `/api/event-categories?parentId=${music.id}&limit=100`);
  assert.equal(genres.status, 200);
  assert.deepEqual(genres.body.categories.map((c: { id: string }) => c.id).sort(), [rock.id, jazz.id].sort());
});

test("public categories nest their active genres; public events filter by genre and show it", async () => {
  const res = await fetch(`${baseUrl}/api/public/event-categories`);
  assert.equal(res.status, 200);
  const { categories } = (await res.json()) as { categories: Array<{ id: string; genres: Array<{ id: string; name: string }> }> };
  assert.ok(!categories.some((c) => c.id === rock.id), "genres are not listed as categories");
  const musicRow = categories.find((c) => c.id === music.id);
  // Active genres only, by sort order then name; the inactive one is left out.
  assert.deepEqual(musicRow?.genres.map((g) => g.id), [jazz.id, rock.id]);

  // The starter genres from the migration sit under the seeded Music category.
  const seededMusic = categories.find((c) => (c as unknown as { slug: string }).slug === "music");
  if (seededMusic) assert.ok(seededMusic.genres.some((g) => g.name === "Bollywood"));

  const city = `GenreCity${ts}`;
  const owner = await prisma.user.findFirstOrThrow({ where: { email: `genre-${ts}@example.com` }, select: { id: true } });
  const membership = await prisma.organizerMembership.findFirstOrThrow({ where: { userId: owner.id }, select: { organizerId: true } });
  const publish = async (title: string, genreId: string | null) => {
    const event = await prisma.event.create({
      data: {
        organizerId: membership.organizerId, ownerId: owner.id, title, eventType: "CONCERT", status: "PUBLISHED", visibility: "public",
        startDate: new Date(Date.now() + 20 * 86400000), endDate: new Date(Date.now() + 21 * 86400000), city, categoryId: music.id, genreId,
      },
      select: { id: true },
    });
    eventIds.push(event.id);
    return event.id;
  };
  const rockShow = await publish(`Rock night ${ts}`, rock.id);
  const jazzShow = await publish(`Jazz night ${ts}`, jazz.id);

  const filtered = await fetch(`${baseUrl}/api/public/events?city=${city}&genreId=${rock.id}`).then((r) => r.json());
  assert.deepEqual(filtered.events.map((e: { id: string }) => e.id), [rockShow]);
  assert.equal(filtered.events[0].genre.id, rock.id);

  const all = await fetch(`${baseUrl}/api/public/events?city=${city}&categoryId=${music.id}`).then((r) => r.json());
  assert.deepEqual(all.events.map((e: { id: string }) => e.id).sort(), [rockShow, jazzShow].sort());

  const detail = await fetch(`${baseUrl}/api/public/events/${jazzShow}`).then((r) => r.json());
  assert.equal(detail.event.genre.name, `Jazz ${ts}`);
});
