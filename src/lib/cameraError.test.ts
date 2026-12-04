import { describe, expect, it } from "vitest";
import { cameraErrorMessage } from "./cameraError";

describe("cameraErrorMessage", () => {
  it("never shows the browser's developer text", () => {
    const msg = cameraErrorMessage("", "Error getting userMedia, error = NotFoundError: Requested device not found");
    expect(msg).toBe("No camera was found on this device. Use manual entry instead.");
    expect(msg).not.toMatch(/userMedia/);
  });
  it("explains a blocked camera", () => {
    expect(cameraErrorMessage("NotAllowedError", "Permission denied")).toMatch(/blocked/);
  });
  it("explains a busy camera and an insecure page", () => {
    expect(cameraErrorMessage("NotReadableError", "Could not start video source")).toMatch(/another app/);
    expect(cameraErrorMessage("", "Camera access requires a secure HTTPS connection.")).toMatch(/HTTPS/);
  });
  it("falls back to a plain sentence", () => {
    expect(cameraErrorMessage("", "weird")).toBe("The camera couldn't start. Try again, or use manual entry.");
  });
});
