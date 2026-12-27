// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listenForZoom, type ZoomAnswer } from "./zoomWheel";

describe("listenForZoom", () => {
  let now = 10_000;
  let map: HTMLElement;
  let stop: () => void;
  let answer: ZoomAnswer = true;
  const zoom = vi.fn((): ZoomAnswer => answer);
  const turn = (target: EventTarget, init: WheelEventInit = {}) => {
    const event = new WheelEvent("wheel", { deltaY: -100, bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  beforeEach(() => {
    now += 10_000;
    answer = true;
    zoom.mockClear();
    vi.spyOn(performance, "now").mockImplementation(() => now);
    map = document.body.appendChild(document.createElement("div"));
    stop = listenForZoom(map, zoom);
  });
  afterEach(() => { stop(); map.remove(); vi.restoreAllMocks(); });

  it("zooms nearer when the wheel is turned up, and keeps the page still", () => {
    expect(turn(map)).toBe(true);
    expect((zoom.mock.calls as unknown[][])[0][0]).toBeCloseTo(1.22, 2);
    expect(turn(map, { deltaY: 100 })).toBe(true);
    expect((zoom.mock.calls as unknown[][])[1][0]).toBeCloseTo(0.82, 2);
  });

  it("leaves a page that is being scrolled alone until the wheel rests", () => {
    turn(document.body);
    now += 100;
    expect(turn(map)).toBe(false);
    now += 300;
    expect(turn(map)).toBe(false);
    expect(zoom).not.toHaveBeenCalled();
    now += 500;
    expect(turn(map)).toBe(true);
  });

  it("lets the page scroll on when there is nothing left to zoom", () => {
    answer = null;
    expect(turn(map, { deltaY: 100 })).toBe(false);
    answer = true;
    now += 50;
    expect(turn(map, { deltaY: 100 })).toBe(false);
    expect(zoom).toHaveBeenCalledTimes(1);
  });

  it("never lets a trackpad pinch zoom the page, and ignores a sideways scroll", () => {
    answer = null;
    expect(turn(map, { ctrlKey: true })).toBe(true);
    zoom.mockClear();
    expect(turn(map, { deltaX: 200, deltaY: 10 })).toBe(false);
    expect(zoom).not.toHaveBeenCalled();
  });
});
