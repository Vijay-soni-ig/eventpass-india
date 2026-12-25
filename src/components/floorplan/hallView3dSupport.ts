import { lazy } from "react";

/** The 3D hall and three.js load only when someone opens the 3D view. */
export const HallView3D = lazy(() => import("@/components/floorplan/three/HallView3D").then((m) => ({ default: m.HallView3D })));

let webglSupport: boolean | null = null;

/** True when this browser can draw WebGL; the 3D switch is not offered otherwise. Checked once. */
export function canUseWebGL(): boolean {
  if (webglSupport !== null) return webglSupport;
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    webglSupport = !!context;
    (context as WebGLRenderingContext | null)?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    webglSupport = false;
  }
  return webglSupport;
}
