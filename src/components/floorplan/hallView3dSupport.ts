import { createElement, lazy, type ComponentProps } from "react";
import type { HallView3D as HallView3DType } from "@/components/floorplan/three/HallView3D";

const load = () => lazy(() => import("@/components/floorplan/three/HallView3D").then((m) => ({ default: m.HallView3D })));
let Hall = load();

/** The 3D hall and three.js load only when someone opens the 3D view. */
export function HallView3D(props: ComponentProps<typeof HallView3DType>) {
  return createElement(Hall, props);
}

/** After the 3D hall could not be loaded: the next opening tries again. */
export function retryHallView3D() {
  Hall = load();
}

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
