import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_ROUTE_STOPS, mergeRoutes, parseRoute, readRoute, readSynced, readVisited, setVisited, toggleRouteStop, writeRoute, writeSynced } from "./myRoute";

function fakeStorage() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, String(value)),
    removeItem: (key: string) => void items.delete(key),
  };
}

describe("my route storage", () => {
  const original = window.localStorage;
  beforeEach(() => Object.defineProperty(window, "localStorage", { value: fakeStorage(), configurable: true }));
  afterEach(() => Object.defineProperty(window, "localStorage", { value: original, configurable: true }));

  it("remembers what was agreed per account", () => {
    writeSynced("e1", "ann", ["s1"]);
    expect(readSynced("e1", "ann")).toEqual(["s1"]);
    expect(readSynced("e1", "bob")).toEqual([]);
    expect(readSynced("e2", "ann")).toEqual([]);
  });

  it("adds and removes stalls per exhibition", () => {
    toggleRouteStop("ex1", "s1");
    toggleRouteStop("ex1", "s2");
    toggleRouteStop("ex2", "s9");
    expect(readRoute("ex1")).toEqual(["s1", "s2"]);
    toggleRouteStop("ex1", "s1");
    expect(readRoute("ex1")).toEqual(["s2"]);
    expect(readRoute("ex2")).toEqual(["s9"]);
  });

  it("ticks stops of the route off and back on, for one exhibition", () => {
    writeRoute("ex1", ["s1", "s2"]);
    setVisited("ex1", "s2", true);
    setVisited("ex1", "s2", true);
    setVisited("ex1", "not-a-stop", true);
    expect(readVisited("ex1")).toEqual(["s2"]);
    expect(readVisited("ex2")).toEqual([]);
    setVisited("ex1", "s2", false);
    expect(readVisited("ex1")).toEqual([]);
  });

  it("forgets a tick when the stop leaves the route, and keeps it when the saved route is joined in", () => {
    writeRoute("ex1", ["s1", "s2"]);
    setVisited("ex1", "s1", true);
    writeRoute("ex1", ["s3", "s1", "s2"]);
    expect(readVisited("ex1")).toEqual(["s1"]);
    toggleRouteStop("ex1", "s1");
    toggleRouteStop("ex1", "s1");
    expect(readVisited("ex1")).toEqual([]);
  });

  it("clears the stored entry when the route is emptied", () => {
    writeRoute("ex1", ["s1"]);
    writeRoute("ex1", []);
    expect(window.localStorage.getItem("myRoute:ex1")).toBeNull();
  });

  it("ignores anything stored that is not a list of stall ids, and caps the length", () => {
    expect(parseRoute("not json")).toEqual([]);
    expect(parseRoute('{"a":1}')).toEqual([]);
    expect(parseRoute('["s1", 2, "", "s1", "s2"]')).toEqual(["s1", "s2"]);
    writeRoute("ex1", Array.from({ length: MAX_ROUTE_STOPS + 5 }, (_, i) => `s${i}`));
    expect(readRoute("ex1")).toHaveLength(MAX_ROUTE_STOPS);
  });
});

describe("joining a browser route with the saved one", () => {
  it("keeps the saved stops first, adds the new local ones, and counts each stall once", () => {
    expect(mergeRoutes(["s3", "s1"], ["s1", "s2"])).toEqual(["s1", "s2", "s3"]);
    expect(mergeRoutes([], ["s1"])).toEqual(["s1"]);
    expect(mergeRoutes(["s1"], [])).toEqual(["s1"]);
  });

  it("keeps a stop off the route when it was removed here or on another device since they last agreed", () => {
    const synced = ["s1", "s2", "s3"];
    expect(mergeRoutes([], synced, synced)).toEqual([]);
    expect(mergeRoutes(["s1", "s3", "new"], ["s1", "s2", "other"], synced)).toEqual(["s1", "other", "new"]);
  });
});
