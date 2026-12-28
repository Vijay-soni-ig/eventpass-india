import { CanvasTexture, DoubleSide, RepeatWrapping, ShaderMaterial, SRGBColorSpace, Vector4, type Color, type MeshStandardMaterial, type Texture } from "three";

/**
 * What the floors and walls are made of, drawn in code so that nothing has to be downloaded: small grey pictures that
 * repeat and only darken the theme's colour under them. Also the light under a hall's lamps and the soft shadow where
 * something stands on the floor.
 */

export type Surface = "carpet" | "panels" | "boards" | "cloth";

/** How many metres one repeat of each picture covers. */
const METRES: Record<Surface, number> = { carpet: 1, panels: 1, boards: 1.2, cloth: 0.25 };
const PIXELS = 128;
const SHARP = 4;

const drawings = new Map<Surface, HTMLCanvasElement>();

/** The same speckles each time, so a hall looks alike whenever it is opened. */
function speckles(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

/** How light each pixel is, 0 to 1. Kept near 1: a stall's colour says whether it is free. */
function shade(surface: Surface, x: number, y: number, chance: number): number {
  const half = PIXELS / 2;
  if (surface === "carpet") {
    // Carpet tiles, laid with the pile turned by a quarter from one to the next.
    const turned = x < half !== y < half;
    const pile = ((turned ? x : y) >> 1) % 2 === 0 ? 0.03 : 0;
    const joint = x % half === 0 || y % half === 0 ? 0.05 : 0;
    return 0.98 - pile - joint - (turned ? 0.03 : 0) - chance * 0.1;
  }
  if (surface === "panels") {
    const edge = Math.min(x, PIXELS - 1 - x);
    return edge < 1 ? 0.72 : edge < 3 ? 1 : 0.97 - chance * 0.015;
  }
  if (surface === "boards") {
    const board = Math.floor(y / (PIXELS / 8));
    const joint = y % (PIXELS / 8) === 0 || (y % (PIXELS / 8) > 0 && x === (board * 53) % PIXELS) ? 0.25 : 0;
    return 0.98 - joint - ((board * 37) % 8) * 0.018 - Math.abs(Math.sin(x * 0.05 + board * 9 + Math.sin(y * 0.8) * 2)) * 0.06 - chance * 0.04;
  }
  return 0.98 - ((x >> 1) + (y >> 1)) % 2 * 0.1 - chance * 0.08;
}

function drawing(surface: Surface): HTMLCanvasElement {
  const done = drawings.get(surface);
  if (done) return done;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = PIXELS;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const image = ctx.createImageData(PIXELS, PIXELS);
    const next = speckles(7);
    for (let i = 0; i < PIXELS * PIXELS; i += 1) {
      const level = Math.round(shade(surface, i % PIXELS, Math.floor(i / PIXELS), next()) * 255);
      image.data.set([level, level, level, 255], i * 4);
    }
    ctx.putImageData(image, 0, 0);
  }
  drawings.set(surface, canvas);
  return canvas;
}

/** The pictures one view has given to the graphics card. Materials share them, so they are freed here and not with a material. */
export class Surfaces {
  private readonly textures = new Map<Surface, Texture>();

  get(surface: Surface): Texture {
    const known = this.textures.get(surface);
    if (known) return known;
    const texture = new CanvasTexture(drawing(surface));
    texture.colorSpace = SRGBColorSpace;
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.anisotropy = SHARP;
    this.textures.set(surface, texture);
    return texture;
  }

  dispose() {
    for (const texture of this.textures.values()) texture.dispose();
    this.textures.clear();
  }
}

/** Rows of lamps over a hall. `strength` 0 switches off the pools of light under them. */
export interface LampLight {
  grid: { value: Vector4 };
  strength: { value: number };
}

export const lampLight = (): LampLight => ({ grid: { value: new Vector4(0, 0, 0, 0) }, strength: { value: 0 } });

export function placeLamps(light: LampLight, width: number, depth: number, columns: number, rows: number) {
  light.grid.value.set(columns / width, (columns - 1) / 2, rows / depth, (rows - 1) / 2);
}

export interface Finish {
  surface?: Surface;
  textures?: Surfaces;
  /** "floor" lays the picture out over the hall, "wall" along the thing itself and up. */
  laid?: "floor" | "wall";
  lamps?: LampLight;
  /** Whoever stands nearer to a walker than this many metres is not drawn, so nobody walks through a body. */
  aside?: number;
  /** Instances carry the colours of a person's parts (see figures.ts). */
  people?: boolean;
}

/** Gives a plain material its surface, the light of the lamps, or a person's colours. All of it runs on the graphics card. */
export function finish<T extends MeshStandardMaterial>(material: T, { surface, textures, laid = "floor", lamps, aside, people }: Finish): T {
  const metres = surface ? METRES[surface] : 1;
  if (surface && textures) material.map = textures.get(surface);
  material.onBeforeCompile = (shader) => {
    if (lamps) Object.assign(shader.uniforms, { lampGrid: lamps.grid, lampStrength: lamps.strength });
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${lamps ? "varying vec2 vInHall;" : ""}${people ? "attribute float part; attribute vec3 legs; attribute vec3 skin; attribute vec3 hair;" : ""}`)
      .replace(
        "#include <uv_vertex>",
        `#include <uv_vertex>
        vec4 inHall = vec4(position, 1.);
        vec3 own = position;
        #ifdef USE_INSTANCING
          inHall = instanceMatrix * inHall;
          own *= vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
        #endif
        inHall = modelMatrix * inHall;
        ${surface ? `vMapUv = ${laid === "floor" ? "inHall.xz" : "vec2(own.x + own.z + .5, own.y)"} / ${metres.toFixed(2)};` : ""}
        ${lamps ? "vInHall = inHall.xz;" : ""}`
      );
    if (people) shader.vertexShader = shader.vertexShader.replace("#include <color_vertex>", "#include <color_vertex>\nvColor = part < .5 ? vColor : part < 1.5 ? legs : part < 2.5 ? skin : hair;");
    if (aside) {
      shader.vertexShader = shader.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        if (distance((modelMatrix * instanceMatrix * vec4(0., 0., 0., 1.)).xz, cameraPosition.xz) < ${aside.toFixed(2)}) transformed *= 0.;`
      );
    }
    if (lamps) {
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec2 vInHall; uniform vec4 lampGrid; uniform float lampStrength;")
        .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb *= 1. + lampStrength * (cos(6.2832 * (vInHall.x * lampGrid.x + lampGrid.y)) + cos(6.2832 * (vInHall.y * lampGrid.z + lampGrid.w)));");
    }
  };
  material.customProgramCacheKey = () => `hall/${surface ?? ""}/${laid}/${!!lamps}/${aside ?? 0}/${!!people}`;
  return material;
}

/**
 * The soft dark edge on the floor around whatever stands on it. One flat square per thing: its size is the thing's
 * footprint with the edge added on every side, and its height in the matrix is how wide that edge is.
 */
export function shadowMaterial(ink: Color): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { ink: { value: ink }, strength: { value: 0.3 } },
    vertexShader: `varying vec2 vAt; varying vec2 vHalf; varying float vEdge;
      void main() {
        vec2 size = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[2].xyz));
        vEdge = length(instanceMatrix[1].xyz);
        vHalf = max(size * .5 - vEdge, 0.);
        vAt = position.xz * size;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `uniform vec3 ink; uniform float strength; varying vec2 vAt; varying vec2 vHalf; varying float vEdge;
      void main() {
        float near = clamp(1. - length(max(abs(vAt) - vHalf, 0.)) / vEdge, 0., 1.);
        gl_FragColor = vec4(ink, strength * near * near);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
}
