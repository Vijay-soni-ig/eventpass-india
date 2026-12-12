import { describe, expect, it } from "vitest";
import { fetchAllPages } from "./fetchAllPages";

const pager = (total: number, size: number) => async (page: number) => ({
  items: Array.from({ length: Math.max(0, Math.min(size, total - (page - 1) * size)) }, (_, i) => (page - 1) * size + i),
  total,
});

describe("fetchAllPages", () => {
  it("loads every page, in order, and stops when all items are in", async () => {
    const result = await fetchAllPages(pager(250, 100));
    expect(result.total).toBe(250);
    expect(result.items).toHaveLength(250);
    expect(result.items[249]).toBe(249);
  });
  it("makes one request when everything fits on the first page", async () => {
    let calls = 0;
    const fetchPage = async (page: number) => { calls += 1; return pager(7, 100)(page); };
    expect((await fetchAllPages(fetchPage)).items).toHaveLength(7);
    expect(calls).toBe(1);
  });
  it("stops at the page limit and on an empty page", async () => {
    expect((await fetchAllPages(pager(10_000, 100), 3)).items).toHaveLength(300);
    expect((await fetchAllPages(async () => ({ items: [], total: 5 }))).items).toEqual([]);
  });
});
