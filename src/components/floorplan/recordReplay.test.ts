import { afterEach, describe, expect, it, vi } from "vitest";
import { canRecordVideo, videoExtension } from "./recordReplay";

afterEach(() => vi.unstubAllGlobals());

describe("the replay video", () => {
  it("is named after what the browser recorded", () => {
    expect(videoExtension(new Blob([], { type: "video/mp4" }))).toBe("mp4");
    expect(videoExtension(new Blob([], { type: "video/webm" }))).toBe("webm");
  });

  it("can be made in a browser that only records MP4, as older Safari does", () => {
    vi.stubGlobal("HTMLCanvasElement", class { captureStream() {} });
    vi.stubGlobal("MediaRecorder", { isTypeSupported: (type: string) => type.startsWith("video/mp4") });
    expect(canRecordVideo()).toBe(true);
    vi.stubGlobal("MediaRecorder", { isTypeSupported: () => false });
    expect(canRecordVideo()).toBe(false);
  });
});
