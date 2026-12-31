import { prisma } from "../../src/lib/prisma";
import { indiaToday } from "../../src/lib/homeSections";

export interface HomeFixtureEvent { title: string; category: string; from: number; to?: number; cover?: string; price?: number; capacity?: number; people?: number }

/**
 * Real rows for the home page: one organizer with events in one city, people who answered on them, exhibitors with a paid
 * stall, and finished events with ratings. `from`/`to` are days from today in India.
 */
export async function createHomeFixtures(tag: string, city: string, events: HomeFixtureEvent[]) {
  const today = indiaToday();
  const day = (n: number) => new Date(today.getTime() + n * 86_400_000);
  const user = (name: string, i: number | string) => prisma.user.create({ data: { email: `home-${tag}-${i}@example.com`, passwordHash: "x", fullName: name } });
  const owner = await user("Home Owner", "owner");
  const organizer = await prisma.organizer.create({ data: { memberships: { create: { userId: owner.id, role: "owner" } }, name: `Home Org ${tag}`, slug: `home-org-${tag}`, city } });
  const people = await Promise.all(Array.from({ length: 12 }, (_, i) => user(["Riya Shah", "Karan Patel", "Meera Joshi"][i] ?? `Person ${i}`, i)));
  const categories = new Map<string, string>();
  for (const name of new Set(events.map((e) => e.category))) {
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    categories.set(name, (await prisma.eventCategory.findFirst({ where: { name } }) ?? await prisma.eventCategory.create({ data: { name, slug } })).id);
  }
  const base = { organizerId: organizer.id, ownerId: owner.id, visibility: "public" as const, status: "PUBLISHED" as const, venue: "Town Hall", city };
  const created = [];
  for (const e of events) {
    const event = await prisma.event.create({
      data: {
        ...base, title: e.title, eventType: "CONFERENCE", categoryId: categories.get(e.category), startDate: day(e.from), endDate: day(e.to ?? e.from), coverImageUrl: e.cover ?? null,
        ...(e.price === undefined ? {} : {
          moduleEnablements: { create: { moduleType: "TICKETING", enabled: true } },
          ticketTypes: { create: { name: "Entry", price: e.price, capacity: e.capacity ?? 500 } },
        }),
      },
    });
    if (e.people) await prisma.eventInterest.createMany({ data: people.slice(0, e.people).map((p) => ({ userId: p.id, eventId: event.id, choice: "INTERESTED" as const })) });
    created.push(event);
  }

  // An expo with three listed exhibitors who paid for a stall, and one who did not choose to be listed.
  const expoEvent = await prisma.event.create({ data: { ...base, title: `Expo ${tag}`, eventType: "EXHIBITION", startDate: day(9), endDate: day(10) } });
  const expo = await prisma.exhibition.create({ data: { ownerId: owner.id, organizerId: organizer.id, eventId: expoEvent.id, name: expoEvent.title, city, startDate: day(9), endDate: day(10), status: "live", visibility: "public" } });
  const hall = await prisma.exhibitionHall.create({ data: { exhibitionId: expo.id, name: "Hall 1" } });
  const plan = await prisma.floorPlan.create({ data: { exhibitionId: expo.id, hallId: hall.id, name: "Plan", status: "published", canvasWidth: 100, canvasHeight: 100 } });
  const brands: Array<{ id: string }> = [];
  for (const [i, name] of ["Mitti Ceramics", "Volt Motors", "Chai Theory", "Hidden Brand"].entries()) {
    const business = await prisma.exhibitorBusiness.create({ data: { ownerId: people[i].id, companyName: `${name} ${tag}`, products: "Handmade pottery, Mugs", directoryListed: i < 3, kycWorkflowStatus: "verified" } });
    const place = await prisma.exhibitionExhibitor.create({ data: { exhibitionId: expo.id, exhibitorBusinessId: business.id, status: "confirmed", confirmedAt: new Date() } });
    const stall = await prisma.stall.create({ data: { exhibitionId: expo.id, code: `A${i + 1}`, price: 1000, status: "sold", exhibitionExhibitorId: place.id } });
    await prisma.floorPlanObject.create({ data: { floorPlanId: plan.id, stallId: stall.id, x: 1, y: 1, width: 5, height: 5 } });
    brands.push(business);
  }

  // Three finished events, each rated by five people; one good comment each is picked for the public, a poor one is too.
  const quotes = ["Came for one plate of dabeli. Left four hours later with three new favourite stalls.", "My son asked to go again. The very next day.", "Four of us, four seats together, and nobody had to chase anyone for money."];
  const past = [];
  for (const [i, comment] of quotes.entries()) {
    const event = await prisma.event.create({ data: { ...base, title: `Past ${i + 1} ${tag}`, eventType: "FESTIVAL", categoryId: categories.get(events[i % events.length].category), startDate: day(-20 - i), endDate: day(-20 - i), ratingPublic: true } });
    for (let p = 0; p < 5; p++) {
      await prisma.eventFeedback.create({ data: { eventId: event.id, userId: people[(i + p) % 12].id, rating: p === 4 ? 2 : 5, comment: p === 0 ? comment : p === 4 ? "Too crowded." : null, featuredAt: p === 0 || p === 4 ? new Date() : null } });
    }
    past.push(event);
  }

  const cleanup = async () => {
    await prisma.event.deleteMany({ where: { organizerId: organizer.id } });
    await prisma.exhibition.deleteMany({ where: { organizerId: organizer.id } });
    await prisma.exhibitorBusiness.deleteMany({ where: { id: { in: brands.map((b) => b.id) } } });
    await prisma.organizer.delete({ where: { id: organizer.id } });
    await prisma.user.deleteMany({ where: { email: { startsWith: `home-${tag}-` } } });
  };
  return { organizer, people, categories, events: created, expoEvent, brands, past, quotes, cleanup };
}
