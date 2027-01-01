/**
 * Turns a camera start failure into words a person at the gate can act on.
 * Browsers throw developer messages ("Error getting userMedia, error = ...");
 * those are never shown as they are. A screen with no box to type in passes `canType` false.
 */
export function cameraErrorMessage(name: string, message: string, canType = true): string {
  const typeIt = canType ? "Type the code instead." : "Please ask the staff.";
  const text = `${name} ${message}`;
  if (/permission|denied|notallowed/i.test(text)) {
    return "Camera access was blocked. Allow the camera in your browser settings, then try again.";
  }
  if (/notfound|devicesnotfound|no camera|requested device not found/i.test(text)) {
    return `No camera was found on this device. ${typeIt}`;
  }
  if (/notreadable|trackstart|in use|could not start video/i.test(text)) {
    return "The camera is being used by another app. Close it and try again.";
  }
  if (/secure|https/i.test(text)) {
    return "The camera only works on a secure (HTTPS) page.";
  }
  if (/unavailable in this browser/i.test(text)) {
    return `This browser can't open the camera. ${typeIt}`;
  }
  return canType ? "The camera couldn't start. Try again, or type the code." : "The camera couldn't start. Try again, or ask the staff.";
}
