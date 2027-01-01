import { describe, expect, it } from "vitest";
import { cameraErrorMessage } from "./cameraError";

describe("cameraErrorMessage", () => {
  it("never shows the browser's developer text", () => {
    const msg = cameraErrorMessage("", "Error getting userMedia, error = NotFoundError: Requested device not found");
    expect(msg).toBe("No camera was found on this device. Type the code instead.");
    expect(msg).not.toMatch(/userMedia/);
  });
  it("sends people at a desk without a box to type in to the staff", () => {
    for (const name of ["NotFoundError", "unavailable in this browser", "Strange"]) expect(cameraErrorMessage(name, "", false)).toMatch(/ask the staff/);
  });
  it("explains a blocked camera", () => {
    expect(cameraErrorMessage("NotAllowedError", "Permission denied")).toMatch(/blocked/);
  });
  it("explains a busy camera and an insecure page", () => {
    expect(cameraErrorMessage("NotReadableError", "Could not start video source")).toMatch(/another app/);
    expect(cameraErrorMessage("", "Camera access requires a secure HTTPS connection.")).toMatch(/HTTPS/);
  });
  it("falls back to a plain sentence", () => {
    expect(cameraErrorMessage("", "weird")).toBe("The camera couldn't start. Try again, or type the code.");
  });
});
