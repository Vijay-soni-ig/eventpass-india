/**
 * Turns a camera start failure into words a person at the gate can act on.
 * Browsers throw developer messages ("Error getting userMedia, error = ...");
 * those are never shown as they are.
 */
export function cameraErrorMessage(name: string, message: string): string {
  const text = `${name} ${message}`;
  if (/permission|denied|notallowed/i.test(text)) {
    return "Camera access was blocked. Allow the camera in your browser settings, then try again.";
  }
  if (/notfound|devicesnotfound|no camera|requested device not found/i.test(text)) {
    return "No camera was found on this device. Use manual entry instead.";
  }
  if (/notreadable|trackstart|in use|could not start video/i.test(text)) {
    return "The camera is being used by another app. Close it and try again.";
  }
  if (/secure|https/i.test(text)) {
    return "The camera only works on a secure (HTTPS) page.";
  }
  if (/unavailable in this browser/i.test(text)) {
    return "This browser can't open the camera. Use manual entry instead.";
  }
  return "The camera couldn't start. Try again, or use manual entry.";
}
