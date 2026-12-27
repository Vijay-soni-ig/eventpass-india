/**
 * Records the sell-out replay as a video: each frame copies the 3D hall into a 2D canvas and adds a caption
 * bar, and MediaRecorder turns that canvas into a file. Browser only; `canRecordVideo` says whether it works here.
 */

/** The video's size: 16:9, sharp enough for a slide or a post. */
export const VIDEO_WIDTH = 1280;
export const VIDEO_HEIGHT = 720;

// MP4 with H.264 first: it plays on every phone and can be posted anywhere, and older Safari records nothing else.
const VIDEO_TYPES = ["video/mp4;codecs=avc1.42E01F", "video/mp4;codecs=avc1", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"];

function videoType(): string | null {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return null;
  return VIDEO_TYPES.find((type) => MediaRecorder.isTypeSupported(type)) ?? null;
}

export function canRecordVideo(): boolean {
  return typeof HTMLCanvasElement !== "undefined" && "captureStream" in HTMLCanvasElement.prototype && videoType() !== null;
}

/** A theme colour as a canvas fill, read from the page's stylesheet (`--card` → `hsl(…)`). */
function themeColour(name: string, alpha = 1): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value ? `hsl(${value} / ${alpha})` : "transparent";
}

export interface Recording {
  /** Ends the recording and gives the video. */
  stop: () => Promise<Blob>;
  /** Ends it and throws the video away. */
  cancel: () => void;
}

/**
 * Starts recording. `capture` draws the hall into the frame; `caption` is read every frame (title, then a line such
 * as "18 of 40 stalls taken · 3 Mar 2026").
 */
export function startRecording(
  capture: (ctx: CanvasRenderingContext2D, width: number, height: number) => void,
  caption: () => { title: string; line: string }
): Recording {
  const type = videoType();
  if (!type) throw new Error("Video recording is not supported in this browser.");
  const canvas = document.createElement("canvas");
  canvas.width = VIDEO_WIDTH;
  canvas.height = VIDEO_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Video recording is not supported in this browser.");
  const font = getComputedStyle(document.body).fontFamily || "sans-serif";
  const colours = { background: themeColour("--card"), bar: themeColour("--card", 0.88), title: themeColour("--foreground"), line: themeColour("--muted-foreground"), accent: themeColour("--primary") };

  let frame = 0;
  const draw = () => {
    ctx.fillStyle = colours.background;
    ctx.fillRect(0, 0, VIDEO_WIDTH, VIDEO_HEIGHT);
    capture(ctx, VIDEO_WIDTH, VIDEO_HEIGHT);
    const text = caption();
    ctx.fillStyle = colours.bar;
    ctx.fillRect(0, VIDEO_HEIGHT - 96, VIDEO_WIDTH, 96);
    ctx.fillStyle = colours.accent;
    ctx.fillRect(0, VIDEO_HEIGHT - 96, 8, 96);
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = colours.title;
    ctx.font = `600 30px ${font}`;
    ctx.fillText(text.title, 40, VIDEO_HEIGHT - 52, VIDEO_WIDTH - 80);
    ctx.fillStyle = colours.line;
    ctx.font = `400 24px ${font}`;
    ctx.fillText(text.line, 40, VIDEO_HEIGHT - 20, VIDEO_WIDTH - 80);
    frame = requestAnimationFrame(draw);
  };
  draw();

  const stream = canvas.captureStream(30);
  const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 5_000_000 });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };
  recorder.start(250);

  const finish = () => {
    cancelAnimationFrame(frame);
    stream.getTracks().forEach((track) => track.stop());
  };
  return {
    stop: () =>
      new Promise<Blob>((resolve) => {
        recorder.onstop = () => {
          finish();
          resolve(new Blob(chunks, { type: type.split(";")[0] }));
        };
        recorder.stop();
      }),
    cancel: () => {
      recorder.onstop = finish;
      if (recorder.state !== "inactive") recorder.stop();
      else finish();
    },
  };
}

/** The ending of a video file's name, from what is in it. */
export const videoExtension = (blob: Blob) => (blob.type.startsWith("video/mp4") ? "mp4" : "webm");

/** Saves a file the way the browser downloads one. */
export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
