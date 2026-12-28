import {
  AmbientLight,
  BackSide,
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  DirectionalLight,
  Float32BufferAttribute,
  FrontSide,
  Group,
  HemisphereLight,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  Quaternion,
  Raycaster,
  RepeatWrapping,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  Texture,
  TextureLoader,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Material,
  type Object3D,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { listenForZoom, type ZoomAnswer } from "@/lib/zoomWheel";
import { DrawSharpness } from "./drawSharpness";
import { figure, POSES } from "./figures";
import { frameHall, usedFloor } from "./frameHall";
import { staffIn, visitorsIn, type Person } from "./hallCrowd";
import { audience, offTheWay, PILLAR_HEIGHT, placeOf, sitting, stallFrame, stallProps, standsOn, type Piece, type Place, type Shape, type Spot, type Tint } from "./places";
import { BOOTH_HEIGHT, backgroundPlacement, type HallScene, type Placed } from "./planToScene";
import { atlasCount, cellAt, drawAtlases, type DrawnAtlases, type LabelSpec } from "./labelAtlas";
import { canWrite, charactersOf, drawGlyphSheet, numbersGeometry, numbersSide, upsideDown, type GlyphSheet, type StallNumber } from "./stallNumbers";
import { boothFurniture, type FurnitureBox } from "./boothFurniture";
import { drawPanels, panelUv, type PanelSpec } from "./panelAtlas";
import { finish, lampLight, placeLamps, shadowMaterial, Surfaces } from "./surfaces";
import { mix, type RGB } from "./themeColours";

/**
 * Draws a HallScene with plain three.js (named imports keep the download small), renders only when something
 * changes, and reports clicks on booths. The React side (HallScene.tsx) owns one of these per 3D view.
 */

export interface BoothLook {
  floor: RGB;
  wall: RGB;
  /** False sinks the booth to a low outline (filtered out), like the faded stalls on the 2D map. */
  raised: boolean;
  selectable: boolean;
  /** A coloured rim around the booth (selected, your stall...). */
  outline: RGB | null;
  label: LabelSpec | null;
  /** The stall number written on the floor, for the view from above. */
  number?: { code: string; colour: RGB } | null;
  /** An exhibitor has this stall, so a counter stands in it. An empty one stays bare: furniture may not come with it. */
  counter?: boolean;
  /** The exhibitor's own booth design, which then says what stands in the stall instead of `counter`. */
  design?: BoothDesignLook | null;
}

export interface BoothDesignLook {
  counter: { at: "back" | "front"; colour: RGB } | null;
  screen: { colour: RGB; panel: Omit<PanelSpec, "aspect"> } | null;
  banner: { at: "left" | "right"; colour: RGB; panel: Omit<PanelSpec, "aspect"> } | null;
}

export interface ElementLook {
  fill: RGB;
  edge: RGB;
  label: LabelSpec | null;
  /** Can be pressed, like a stage with a schedule. */
  selectable?: boolean;
}

export interface HallData {
  scene: HallScene;
  booths: BoothLook[];
  elements: ElementLook[];
  /** Around the hall. */
  surround: RGB;
  /** The hall floor. */
  floor: RGB;
  /** Light from above, and the plain backs of boards. */
  sky: RGB;
  fontFamily: string;
  background: { url: string; opacity: number; brightness: number; fit: string | null } | null;
  /** People in the hall and at the stalls; null for a hall that shows a measurement or a story of its own. */
  people?: PeopleLook | null;
  /** The building around someone who walks the aisles; from above it would only be in the way. */
  room: RoomLook;
}

export interface PeopleLook { clothes: RGB[]; legs: RGB[]; skin: RGB[]; hair: RGB[] }
/** `things` are the materials of what stands in the hall: posts, table tops, plants, chairs. */
export interface RoomLook { wall: RGB; ceiling: RGB; beam: RGB; lamp: RGB; carpet: RGB; things: Record<Exclude<Tint, "fill" | "edge" | "soft">, RGB> }

/** A label board: upright boards face along their turn; flat ones lie on the floor and are turned to the viewer. */
interface QuadPlace {
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  rotationY: number;
  flat?: boolean;
}

export interface Quad extends QuadPlace {
  label: LabelSpec;
  /** A board against a wall that shows the same picture, so it takes no room of its own in the atlas. */
  again?: QuadPlace | null;
}

const UP = new Vector3(0, 1, 0);
const FLOOR_PLANE = new Plane(UP, 0);
const ROUTE_WIDTH = 0.45;
/** Eye height while walking the aisles, in metres. */
const EYE_HEIGHT = 1.6;
/** Walking pace (a brisk walk, so a big hall does not take minutes) and with Shift held, in metres per second. */
const WALK_SPEED = 2.5;
const RUN_SPEED = 5;
/** Turning speed with the keys or the on-screen buttons, in radians per second. */
const TURN_SPEED = 1.8;
/** How far a drag turns the view, in radians per pixel. */
const LOOK_PER_PIXEL = 0.005;
const MAX_PITCH = 0.6;
/** What a walker takes in up and down, and what the camera over the hall does, in degrees. */
const WALK_FOV = 60;
const HALL_FOV = 45;
/** How much nearer a walker can look, as with a phone's camera. */
const MAX_WALK_ZOOM = 5;
const ZOOM_KEYS: Record<string, number> = { "+": 1 / 1.4, "=": 1 / 1.4, "-": 1.4, "0": MAX_WALK_ZOOM };
/** The hall's ceiling and the lamps under it, in metres. */
const ROOM_HEIGHT = 8;
const LAMPS_EVERY = 6;
const WALL_SHARE = 0.72;
/** How much wider than the plan the building is, in metres. */
const ROOM_BEYOND = 3;
/** The sun and the light from everywhere: outside the hall, and under its lamps, where shadows are soft. */
const DAYLIGHT = { sun: 1.6, around: 1.25 };
const LAMPLIGHT = { sun: 1.1, around: 2.1 };
/** Someone nearer to a walker than this has stepped aside, so nobody walks through a body. */
const STEPS_ASIDE = 1.9;
/** How much brighter the floor is under a lamp than between two, for a walker. */
const LAMP_POOLS = 0.085;
/** How far the soft shadow around things on the floor reaches, in metres. */
const SOFT_EDGE = { stall: 0.45, thing: 0.28, person: 0.34 };
/** How much of the carpet's colour the hall's floor has when seen from above, where the stalls' colours have to stand out. */
const CARPET_FROM_ABOVE = 0.03;
/** The share of seats before a stage and at tables that is taken. */
const SEATS_TAKEN = 0.45;
/** The opening from the entrance: how long it takes, and where it starts from. */
const ENTRANCE = { seconds: 2.6, height: 3.4, back: 5, ahead: 16 };
/** Pace of a guided walk along a planned route, in metres per second. */
const TOUR_SPEED = 3;

type PathTo = (from: { x: number; z: number }, to: { x: number; z: number }) => Array<{ x: number; z: number }>;

/** What a walker is doing: where they stand, which way they look, and what keys or buttons they are holding. */
interface WalkState {
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  /** Takes a step from (x, z) by (dx, dz) and says where the walker ends up (stopped or slid by walls). */
  move: (x: number, z: number, dx: number, dz: number) => { x: number; z: number };
  /** The way through the aisles to a pressed spot; empty when it cannot be reached. */
  pathTo: PathTo | null;
  keys: Set<string>;
  /** Held on-screen buttons: -1 back / 1 forward, -1 left / 1 right. */
  pad: { move: number; turn: number };
  last: number;
  drag: { x: number; y: number } | null;
  /** 1 is what the eyes see. */
  zoom: number;
  /** A guided walk: the points still to reach. Any key or button press hands control back to the walker. */
  tour: { points: Array<{ x: number; z: number }>; next: number } | null;
}

const KEY_FORWARD = new Set(["ArrowUp", "w", "W"]);
const KEY_BACK = new Set(["ArrowDown", "s", "S"]);
const KEY_LEFT = new Set(["ArrowLeft", "a", "A"]);
const KEY_RIGHT = new Set(["ArrowRight", "d", "D"]);

/** Keys pressed here belong to that control, not to the walk. */
function typingIn(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  if (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)) return true;
  // Widgets that use the arrow keys themselves keep them.
  return typeof el.closest === "function" && !!el.closest('[role="listbox"],[role="menu"],[role="combobox"],[role="slider"],[role="radiogroup"],[role="tablist"],[role="option"]');
}

/** A flat strip of the given width along a polyline, lying just above the floor. */
export function ribbonGeometry(points: Array<{ x: number; z: number }>, width: number, y: number): BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  points.forEach((p, i) => {
    const a = points[Math.max(0, i - 1)];
    const b = points[Math.min(points.length - 1, i + 1)];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz) || 1;
    const nx = (-dz / len) * (width / 2);
    const nz = (dx / len) * (width / 2);
    pos.push(p.x + nx, y, p.z + nz, p.x - nx, y, p.z - nz);
    if (i > 0) {
      const k = i * 2;
      idx.push(k - 2, k, k - 1, k - 1, k, k + 1);
    }
  });
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}
const LOW_WALL = 0.25;
const FLOOR_TILE = 0.06;
const CLICK_SLOP_PX = 6;
/**
 * Looking down at least this steeply (sine of the angle), stall numbers are written over the name boards and walls, as
 * on a map. Lower, a number seen through a wall would look like it belongs to the stall in front.
 */
const NUMBERS_ON_TOP_FROM = Math.sin((50 * Math.PI) / 180);
/** How long the browser gets to bring lost graphics back before the view gives up, in milliseconds. */
const RESTORE_WAIT_MS = 3000;
/** Without a new frame for this long, the hall stands still. */
const SHARPEN_AFTER_MS = 150;
/** Pressing the floor further away than this (near the horizon) is not a place to walk to, in metres. */
const MAX_WALK_TO_METRES = 60;

const colour = (c: RGB) => new Color().setRGB(c[0], c[1], c[2], SRGBColorSpace);
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const easeOut = (t: number) => 1 - (1 - t) ** 3;
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

interface Box extends Placed {
  y: number;
  height: number;
}

function instancedBoxes(boxes: Box[], colours: RGB[], material: Material, shape: BufferGeometry = new BoxGeometry()): InstancedMesh {
  const mesh = new InstancedMesh(shape, material, Math.max(1, boxes.length));
  mesh.count = boxes.length;
  const m = new Matrix4();
  const q = new Quaternion();
  const p = new Vector3();
  const s = new Vector3();
  boxes.forEach((b, i) => {
    p.set(b.x, b.y, b.z);
    q.setFromAxisAngle(UP, b.rotationY);
    s.set(Math.max(b.width, 0.001), Math.max(b.height, 0.001), Math.max(b.depth, 0.001));
    mesh.setMatrixAt(i, m.compose(p, q, s));
    if (colours.length) mesh.setColorAt(i, colour(colours[i]));
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  return mesh;
}

function quadCorners(q: QuadPlace): Vector3[] {
  const c = Math.cos(q.rotationY);
  const s = Math.sin(q.rotationY);
  const hw = q.width / 2;
  const hh = q.height / 2;
  if (q.flat) {
    const at = (lx: number, lz: number) => new Vector3(q.x + lx * c + lz * s, q.y, q.z - lx * s + lz * c);
    return [at(-hw, hh), at(hw, hh), at(hw, -hh), at(-hw, -hh)];
  }
  const at = (lx: number, ly: number) => new Vector3(q.x + lx * c, q.y + ly, q.z - lx * s);
  return [at(-hw, -hh), at(hw, -hh), at(hw, hh), at(-hw, hh)];
}

/** A text on the floor: which geometry it is in, and its first corner there. */
interface FlatLabel {
  quad: Quad;
  atlas: number;
  corner: number;
}

/** One geometry per atlas for the printed faces, one for the plain backs of upright boards. */
function buildLabelGeometries(quads: Quad[]): { fronts: BufferGeometry[]; back: BufferGeometry; flats: FlatLabel[] } {
  const count = quads.length;
  const per = Array.from({ length: atlasCount(count) }, () => ({ pos: [] as number[], uv: [] as number[], idx: [] as number[] }));
  const back = { pos: [] as number[], idx: [] as number[] };
  const flats: FlatLabel[] = [];
  quads.forEach((q, i) => {
    const cell = cellAt(i, count);
    const target = per[cell.atlas];
    const corners = quadCorners(q);
    if (q.flat) flats.push({ quad: q, atlas: cell.atlas, corner: target.pos.length / 3 });
    for (const face of q.again ? [corners, quadCorners(q.again)] : [corners]) {
      const base = target.pos.length / 3;
      face.forEach((v) => target.pos.push(v.x, v.y, v.z));
      target.uv.push(cell.u0, cell.v0, cell.u1, cell.v0, cell.u1, cell.v1, cell.u0, cell.v1);
      target.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    if (!q.flat) {
      const b = back.pos.length / 3;
      corners.forEach((v) => back.pos.push(v.x, v.y, v.z));
      back.idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
    }
  });
  const make = (pos: number[], idx: number[], uv?: number[]) => {
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(pos, 3));
    if (uv) g.setAttribute("uv", new Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  };
  return { fronts: per.map((p) => make(p.pos, p.idx, p.uv)), back: make(back.pos, back.idx), flats };
}

/** The upright sign of a place, at the size of its board. */
const signPlace = ({ x, y, z, yaw, width }: NonNullable<Place["sign"]>) => ({ x, y, z, width, height: width / 6, rotationY: yaw });

const BLACK: RGB = [0, 0, 0];

/** The soft shadow around a footprint: how far it reaches, and the floor it lies on. */
const softEdge = (at: Placed, edge: number, y = 0.012): Box => ({ ...at, y, width: at.width + edge * 2, depth: at.depth + edge * 2, height: edge });

/** What stands in the booths: each box with its colour and the booth it belongs to. */
function standingBoxes({ scene, booths, sky }: HallData): Array<{ box: Box; colour: RGB; owner: number }> {
  return scene.booths.flatMap((booth, owner) => {
    const look = booths[owner];
    if (!look?.raised) return [];
    const { design } = look;
    if (!design) return look.counter && booth.counter ? [{ box: { ...booth.counter, y: booth.counter.height / 2 }, colour: sky, owner }] : [];
    const colours: Record<FurnitureBox["part"], RGB> = {
      counter: design.counter?.colour ?? sky,
      screen: mix(design.screen?.colour ?? sky, BLACK, 0.6),
      stand: mix(design.screen?.colour ?? sky, BLACK, 0.6),
      banner: design.banner?.colour ?? sky,
      foot: mix(design.banner?.colour ?? sky, BLACK, 0.6),
    };
    return boothFurniture(booth, { counter: design.counter?.at, screen: !!design.screen, banner: design.banner?.at }).boxes.map((box) => ({ box, colour: colours[box.part], owner }));
  });
}

/** The printed faces of exhibitors' screens and banners. */
function boothPanels({ scene, booths }: HallData): Array<{ place: QuadPlace; spec: PanelSpec }> {
  return scene.booths.flatMap((booth, i) => {
    const look = booths[i];
    if (!look?.raised || !look.design) return [];
    const { screen, banner } = look.design;
    return boothFurniture(booth, { screen: !!screen, banner: banner?.at }).panels.flatMap((place) => {
      const panel = place.part === "screen" ? screen?.panel : banner?.panel;
      return panel ? [{ place, spec: { ...panel, aspect: place.width / place.height } }] : [];
    });
  });
}

const placesOf = (scene: HallScene) => scene.elements.map((element) => placeOf(scene, element));
/** How far a sign's two boards lie from its middle: outside the beam of a gate and the screen of a stage. */
const SIGN_OUT: Record<string, number> = { entrance: 0.12, exit: 0.12, stage: 0.075 };

/** Name boards over booth fronts, and signs or floor text for plan elements. */
export function labelQuads(data: Pick<HallData, "scene" | "booths" | "elements">, places = placesOf(data.scene)): Quad[] {
  const { scene, booths, elements } = data;
  const list: Quad[] = [];
  scene.booths.forEach((booth, i) => {
    const look = booths[i];
    if (!look?.label || !look.raised) return;
    for (const f of booth.fascias) list.push({ x: f.x, y: f.y, z: f.z, width: f.width, height: f.height, rotationY: f.rotationY, label: { ...look.label, aspect: f.width / f.height }, again: look.design?.screen ? null : booth.backBoard });
  });
  scene.elements.forEach((element, i) => {
    const label = elements[i]?.label;
    if (!label || element.type === "pillar") return;
    const facing = element.width >= element.depth ? element.rotationY : element.rotationY + Math.PI / 2;
    if (element.type === "label" || element.type === "aisle") {
      const width = Math.min(Math.max(element.width, element.depth), 12);
      const height = Math.max(0.4, Math.min(element.width, element.depth, width / 4));
      list.push({ x: element.x, y: 0.02, z: element.z, width, height, rotationY: facing, flat: true, label: { ...label, aspect: width / height } });
      return;
    }
    const place = places[i]?.sign;
    if (!place) return;
    const sign = signPlace(place);
    // One board to each side, with what holds them between.
    for (const turn of [0, Math.PI]) {
      const out = SIGN_OUT[element.type] ?? 0.05;
      list.push({ ...sign, x: sign.x + Math.sin(sign.rotationY + turn) * out, z: sign.z + Math.cos(sign.rotationY + turn) * out, rotationY: sign.rotationY + turn, label: { ...label, aspect: sign.width / sign.height } });
    }
  });
  return list;
}

/** A potted plant's leaves in a box of one metre: long blades that rise from the middle and bend outwards. */
function leaves(): BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < 16; i += 1) {
    const turn = i * 2.4;
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    // The inner blades stand up, the outer ones hang over.
    const lean = 0.12 + (i / 16) * 0.38;
    const top = 0.5 - (i / 16) * 0.42;
    const at = (out: number, y: number, side: number) => pos.push(c * out - s * side, y, s * out + c * side);
    const base = pos.length / 3;
    at(0.02, -0.5, 0);
    at(lean * 0.55, (top - 0.5) / 2 + 0.12, 0.07);
    at(lean * 0.55, (top - 0.5) / 2 + 0.12, -0.07);
    at(lean, top, 0);
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(pos, 3));
  geometry.setIndex(idx);
  geometry.computeVertexNormals();
  return geometry;
}

/** The form each kind of piece has. Round things are drawn coarsely: there are many. */
const SHAPES: Record<Shape, () => BufferGeometry> = {
  box: () => new BoxGeometry(),
  mat: () => new BoxGeometry(),
  round: () => new CylinderGeometry(0.5, 0.5, 1, 14),
  leaf: () => leaves(),
  deck: () => new BoxGeometry(),
};

function disposeTree(root: Object3D) {
  root.traverse((o) => {
    const mesh = o as Mesh;
    mesh.geometry?.dispose();
    // The other form of a person, see buildCrowd.
    for (const shape of [o.userData.near, o.userData.far]) (shape as BufferGeometry | undefined)?.dispose();
    const material = mesh.material as Material | Material[] | undefined;
    (Array.isArray(material) ? material : material ? [material] : []).forEach((m) => {
      const { map } = m as MeshBasicMaterial;
      // A surface picture is shared by many materials and freed with the view (see Surfaces).
      if (map && map.wrapS !== RepeatWrapping) map.dispose();
      m.dispose();
    });
  });
}

interface Flight {
  fromPos: Vector3;
  toPos: Vector3;
  fromTarget: Vector3;
  toTarget: Vector3;
  start: number;
  duration: number;
  rise: boolean;
  opening?: boolean;
  /** Booth height share at the start, so an interrupted rise carries on from where it was. */
  riseFrom: number;
}

/** Set once a view found this device too slow for everything, so that the next one opens with less right away. */
let tooMuch = false;

export class HallRenderer {
  private readonly renderer: WebGLRenderer;
  private readonly camera = new PerspectiveCamera(HALL_FOV, 1, 0.1, 1000);
  private readonly world = new Scene();
  private readonly controls: OrbitControls;
  private readonly hemisphere = new HemisphereLight();
  private readonly raycaster = new Raycaster();
  private readonly resizeObserver: ResizeObserver;
  /** The camera shows the whole hall, or is on its way there, and nobody has moved it since. */
  private whole = false;
  private readonly rising = new Group();
  private statics = new Group();
  private boothsGroup = new Group();
  private labelsGroup = new Group();
  private backgroundMesh: Mesh | null = null;
  private routeMesh: Mesh | null = null;
  private readonly routeMaterial = new MeshBasicMaterial({ toneMapped: false, side: DoubleSide });
  private hereMesh: Group | null = null;
  private numbersMesh: Mesh | null = null;
  /** The texts on the floor, and the geometries they are in, for turning them to the viewer. */
  private flatLabels: FlatLabel[] = [];
  private labelFronts: BufferGeometry[] = [];
  /** The side of the hall the stall numbers and floor texts are written to be read from. */
  private numbersFrom = 0;
  private numbersSheet: { key: string; glyphs: GlyphSheet["glyphs"] } | null = null;
  /** One material for all stall numbers, kept for the same reason as the route's. */
  private readonly numbersMaterial = new MeshBasicMaterial({ toneMapped: false, transparent: true, depthWrite: false, vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2 });
  private restoreTimer = 0;
  private lost = false;
  /**
   * Two specks under the floor, drawn in every frame from the first: one in the route's material, one like a stall's
   * outline. A graphics driver may only finish a shader the first time something is drawn with it, which made the
   * first route or outline hold the page for up to half a second on a big hall; drawn while the hall opens, those
   * shaders are ready (and stay ready) before anyone asks for them.
   */
  private readonly shaderKeepers = new Group();
  /**
   * Meshes replaced by a rebuild, freed only after the next frame is drawn. Freeing them first would let three.js
   * drop the compiled shaders the new meshes need (when no material uses a program any more it is deleted), so every
   * rebuild — a selected stall, a filter, a replay step, a live refresh — compiled them all again: about a third of a
   * second on a modest graphics card.
   */
  private retired: Object3D[] = [];
  private backgroundKey = "";
  /** Where the boards are (and the font and back colour): when it is unchanged, only changed boards are redrawn. */
  private labelsLayoutKey = "";
  private labelKeys: string[] = [];
  private labelAtlases: DrawnAtlases | null = null;
  private labelTextures: Texture[] = [];
  private cancelLabels: (() => void) | null = null;
  private panelsKey = "";
  private panelsMesh: Mesh | null = null;
  private cancelPanels: (() => void) | null = null;
  /** Plan elements that can be pressed, and how far the last ray went before it met a booth. */
  private pickableElements: Array<{ object: Object3D; index: number }> = [];
  private boothDistance = Infinity;
  /** Frames and furniture of the stalls that cannot be pressed themselves; they rise with the walls. */
  private dressing: Group[] = [];
  private pickables: Array<{ mesh: InstancedMesh; owners: number[] }> = [];
  private data: HallData | null = null;
  private size = 0;
  private flight: Flight | null = null;
  private frame = 0;
  private pointerDown: { x: number; y: number } | null = null;
  private disposed = false;
  private walk: WalkState | null = null;
  /** Fingers on the picture while walking: two of them zoom. */
  private readonly fingers = new Map<number, { x: number; y: number }>();
  private readonly stopZoomWheel: () => void;
  private readonly sun = new DirectionalLight(0xffffff, 1.9);
  /** Seen only while walking. */
  private room: Group | null = null;
  private floorMaterial: MeshStandardMaterial | null = null;
  private readonly surfaces = new Surfaces();
  private readonly lamps = lampLight();
  /** What the elements of the plan stand for, worked out once for each plan. */
  private places: { scene: HallScene; list: Array<Place | null>; rows: Array<ReturnType<typeof audience>> } | null = null;
  /** The mesh of the pillars, which reach the ceiling while someone walks under it. */
  private pillars: Object3D[] = [];
  private crowd: Group | null = null;
  private crowdKey: unknown[] = [];
  private visitors: { scene: HallScene; people: Person[] } | null = null;
  /** The way drawn on the floor; no chair stands on it. */
  private way: Array<{ x: number; z: number }> | null = null;
  /** Drawn without soft shadows, plants, table sets and every other visitor, on a device that cannot keep up. */
  private simple = tooMuch;
  private hovered: number | null = null;
  private readonly sharpness = new DrawSharpness(Math.min(2, window.devicePixelRatio || 1));
  /** When a picture was last taken: while a film is made of the hall, every frame stays sharp. */
  private capturedAt = -Infinity;
  /** Draws the picture sharp again once the hall stands still. */
  private sharpenTimer = 0;

  constructor(
    private readonly container: HTMLElement,
    private readonly options: {
      animate: boolean;
      /** Open with the rise from the entrance instead of the short one from the plan. */
      fromEntrance?: boolean;
      onSelect: (boothIndex: number) => void;
      onSelectElement?: (elementIndex: number) => void;
      onWalkEnd?: () => void;
      /** The mouse rests on a booth: its index and where the name goes, in pixels inside the view. Null when it leaves. */
      onHover?: (booth: { index: number; x: number; y: number } | null) => void;
      /** The browser took the graphics away (a phone short of memory) and did not give them back. */
      onLost?: () => void;
    }
  ) {
    this.renderer = new WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(this.sharpness.still);
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.setAttribute("aria-hidden", "true");
    container.appendChild(this.renderer.domElement);

    const speck = new BoxGeometry(0.001, 0.001, 0.001);
    for (const material of [this.routeMaterial, new MeshBasicMaterial({ toneMapped: false })]) {
      const keeper = new Mesh(speck, material);
      keeper.position.y = -1;
      keeper.frustumCulled = false;
      this.shaderKeepers.add(keeper);
    }
    this.world.add(this.hemisphere, this.statics, this.boothsGroup, this.rising, this.shaderKeepers);
    this.rising.add(this.labelsGroup);
    this.world.add(this.sun, this.sun.target, new AmbientLight(0xffffff, 0.15));
    this.camera.near = 0.5;
    // The hall stands still, so its shadows are drawn once after each change and not with every frame.
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.autoUpdate = false;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.normalBias = 0.06;

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.08;
    this.controls.minDistance = 1.5;
    // What the mouse points at comes nearer, not the middle of the hall.
    this.controls.zoomToCursor = true;
    this.controls.screenSpacePanning = false;
    this.controls.listenToKeyEvents(this.renderer.domElement);
    this.controls.addEventListener("change", this.requestRender);
    this.controls.addEventListener("start", this.onMoved);
    // The name is placed for the view as it was; once the view moves it would hang over another booth.
    this.controls.addEventListener("change", this.clearHover);

    const el = this.renderer.domElement;
    el.addEventListener("pointerdown", this.onPointerDown);
    el.addEventListener("pointerup", this.onPointerUp);
    el.addEventListener("pointermove", this.onPointerMove);
    el.addEventListener("pointercancel", this.onPointerCancel);
    this.stopZoomWheel = listenForZoom(container, this.onZoomWheel);
    el.addEventListener("pointerleave", this.clearHover);
    el.addEventListener("webglcontextlost", this.onContextLost);
    el.addEventListener("webglcontextrestored", this.onContextRestored);
    document.addEventListener("visibilitychange", this.waitForRestore);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
  }

  /** Replaces what is shown. Labels and the venue image are only rebuilt when they actually change. */
  setData(data: HallData) {
    const first = this.data === null;
    // The booth under the mouse may have changed or been filtered away.
    this.clearHover();
    this.data = data;
    this.size = Math.max(data.scene.width, data.scene.depth, 10);
    this.hemisphere.color = colour(data.sky);
    this.hemisphere.groundColor = colour(data.surround);
    // The same all round, so that the hall does not lie on a sheet with an edge.
    this.world.background = colour(data.surround);
    this.aimSun();
    this.buildStatics(data);
    this.buildBooths(data);
    this.buildLabels(data);
    this.buildPanels(data);
    this.buildNumbers(data);
    this.buildCrowd(data);
    this.lighten();
    this.buildBackground(data);
    this.renderer.shadowMap.needsUpdate = true;
    if (first) this.opening();
    this.requestRender();
  }

  /** Slowly circle the hall (the sell-out replay), or stop. */
  setOrbit(on: boolean) {
    this.controls.autoRotate = on;
    if (on) this.whole = false;
    this.controls.autoRotateSpeed = 0.6;
    this.requestRender();
  }

  /**
   * Draws the hall as it is now into a 2D canvas, filling `width` × `height` (cropped, not stretched), for recording.
   * Rendered and copied in one go, as the WebGL picture is only readable straight after it is drawn. Without the walk on
   * the floor: it guides the person looking here, and in a picture it is a bar that leads nowhere.
   */
  captureFrame(ctx: CanvasRenderingContext2D, width: number, height: number) {
    this.capturedAt = performance.now();
    this.drawAt(this.sharpness.still);
    this.layNumbers();
    if (this.routeMesh) this.routeMesh.visible = false;
    this.renderer.render(this.world, this.camera);
    if (this.routeMesh) this.routeMesh.visible = true;
    this.freeRetired();
    const source = this.renderer.domElement;
    const scale = Math.max(width / source.width, height / source.height);
    const w = source.width * scale;
    const h = source.height * scale;
    ctx.drawImage(source, (width - w) / 2, (height - h) / 2, w, h);
  }

  /** Back to the overview. */
  reset() {
    this.endWalk(true);
    this.flyTo(this.overview().pos, this.overview().target, 0.7);
    this.whole = true;
  }

  /** Moves closer (below 1) or further away (above 1) from what the camera looks at. Presses in a row add up. */
  zoomBy(factor: number) {
    if (this.walk) {
      this.walk.zoom = Math.min(MAX_WALK_ZOOM, Math.max(1, this.walk.zoom / factor));
      this.requestRender();
      return;
    }
    const target = (this.flight?.toTarget ?? this.controls.target).clone();
    const offset = (this.flight?.toPos ?? this.camera.position).clone().sub(target);
    const distance = Math.min(this.controls.maxDistance, Math.max(this.controls.minDistance, offset.length() * factor));
    this.flyTo(target.clone().add(offset.setLength(distance)), target, 0.3);
  }

  /** Fly to a hall point (metres), looking from `from` (a stall's front) or else from the front of the hall. */
  focus(x: number, z: number, from: { x: number; z: number } = { x, z: z + 11 }) {
    this.endWalk(true);
    this.flyTo(new Vector3(from.x, 9, from.z), new Vector3(x, 0, z), 0.8);
  }

  /** Draws a walk on the floor as a ribbon (hall points, in order), or removes it with null. */
  showRoute(points: Array<{ x: number; z: number }> | null, tint: RGB) {
    if (this.routeMesh) {
      this.world.remove(this.routeMesh);
      this.routeMesh.geometry.dispose();
      this.routeMesh = null;
    }
    const before = this.way;
    this.way = points && points.length >= 2 ? points : null;
    if (this.data && (before || this.way) && this.placesFor(this.data.scene).rows.some(({ seats }) => seats.length > 0)) {
      this.buildCrowd(this.data);
      this.lighten();
      this.renderer.shadowMap.needsUpdate = true;
    }
    if (points && points.length >= 2) {
      // One material for every route: no other mesh is drawn double-sided, so freeing it would drop its shader and
      // the next route would wait for it to compile again.
      this.routeMaterial.color = colour(tint);
      this.routeMesh = new Mesh(ribbonGeometry(points, ROUTE_WIDTH, 0.025), this.routeMaterial);
      this.world.add(this.routeMesh);
    }
    this.requestRender();
  }

  /** Marks where the visitor is with a pin that hangs above the booths, so it is seen over them and clears a walker's head. */
  showHere(at: { x: number; z: number } | null, tint: RGB) {
    if (this.hereMesh) {
      this.world.remove(this.hereMesh);
      this.retire(this.hereMesh);
      this.hereMesh = null;
    }
    if (at) {
      // Drawn after the stall numbers, which would otherwise be written across it.
      const material = new MeshBasicMaterial({ toneMapped: false, color: colour(tint), transparent: true });
      const tip = new Mesh(new ConeGeometry(0.6, 1.5, 24), material);
      tip.rotation.x = Math.PI;
      tip.position.y = 0.75;
      const head = new Mesh(new SphereGeometry(0.75, 24, 16), material);
      head.position.y = 1.75;
      this.hereMesh = new Group();
      this.hereMesh.add(tip, head);
      tip.renderOrder = head.renderOrder = 1;
      this.hereMesh.position.set(at.x, BOOTH_HEIGHT + 0.1, at.z);
      this.world.add(this.hereMesh);
    }
    this.requestRender();
  }

  /**
   * Look at a stall from a hall point on the visitor's approach. The camera hovers over the aisle (a few metres up)
   * rather than at eye height: in a packed hall the neighbouring booths' walls would hide the stall otherwise.
   */
  lookFrom(from: { x: number; y: number; z: number }, at: { x: number; z: number }) {
    this.endWalk(true);
    this.flyTo(new Vector3(from.x, from.y, from.z), new Vector3(at.x, 1.2, at.z), 1.6);
  }

  /**
   * Walk the aisles: the camera comes down to eye height at `start`, facing `yaw` (0 = +z, growing towards +x).
   * Arrow keys or W A S D walk and turn, Shift walks faster, a drag looks around, Esc stops. `move` keeps the
   * walker out of booths and inside the hall. With `tour` (hall points) the walker follows that path on their own
   * until they press a key or a button. With `pathTo`, pressing the floor walks there the same way.
   */
  startWalk(start: { x: number; z: number; yaw: number }, move: WalkState["move"], tour: Array<{ x: number; z: number }> | null = null, pathTo: PathTo | null = null) {
    if (!this.walk) {
      window.addEventListener("keydown", this.onKeyDown);
      window.addEventListener("keyup", this.onKeyUp);
      window.addEventListener("blur", this.onBlur);
    }
    this.walk = { x: start.x, z: start.z, yaw: start.yaw, pitch: 0, move, pathTo, keys: new Set(), pad: { move: 0, turn: 0 }, last: performance.now(), drag: null, zoom: 1, tour: tour && tour.length > 1 ? { points: tour, next: 1 } : null };
    this.controls.enabled = false;
    this.enterRoom(true);
    this.whole = false;
    const eye = new Vector3(start.x, EYE_HEIGHT, start.z);
    this.flyTo(eye, this.lookPoint(this.walk), 1.2);
  }

  /** Back from walking to the overview. */
  stopWalk() {
    if (!this.walk) return;
    this.endWalk(false);
    this.flyTo(this.overview().pos, this.overview().target, 1);
    this.whole = true;
  }

  /** The on-screen walk buttons: move -1 back / 1 forward, turn -1 left / 1 right, 0 when released. */
  setWalkInput(input: { move: number; turn: number }) {
    if (!this.walk) return;
    this.walk.pad = input;
    this.walk.last = performance.now();
    this.requestRender();
  }

  private retire(root: Object3D) {
    this.retired.push(root);
  }

  private freeRetired() {
    if (this.retired.length === 0) return;
    for (const root of this.retired) disposeTree(root);
    this.retired = [];
  }

  dispose() {
    this.endWalk(false);
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.cancelLabels?.();
    this.cancelPanels?.();
    this.resizeObserver.disconnect();
    const el = this.renderer.domElement;
    el.removeEventListener("pointerdown", this.onPointerDown);
    el.removeEventListener("pointerup", this.onPointerUp);
    el.removeEventListener("pointermove", this.onPointerMove);
    el.removeEventListener("pointercancel", this.onPointerCancel);
    this.stopZoomWheel();
    el.removeEventListener("pointerleave", this.clearHover);
    el.removeEventListener("webglcontextlost", this.onContextLost);
    el.removeEventListener("webglcontextrestored", this.onContextRestored);
    document.removeEventListener("visibilitychange", this.waitForRestore);
    window.clearTimeout(this.restoreTimer);
    window.clearTimeout(this.sharpenTimer);
    this.controls.removeEventListener("change", this.clearHover);
    this.controls.removeEventListener("change", this.requestRender);
    this.controls.removeEventListener("start", this.onMoved);
    this.controls.stopListenToKeyEvents();
    this.controls.dispose();
    this.sun.dispose();
    disposeTree(this.world);
    this.freeRetired();
    this.surfaces.dispose();
    this.routeMaterial.dispose();
    this.numbersMaterial.map?.dispose();
    this.numbersMaterial.dispose();
    this.renderer.dispose();
    el.remove();
  }

  private lookPoint(walk: WalkState): Vector3 {
    const flat = Math.cos(walk.pitch);
    return new Vector3(walk.x + Math.sin(walk.yaw) * flat, EYE_HEIGHT + Math.sin(walk.pitch), walk.z + Math.cos(walk.yaw) * flat);
  }

  /** Leaves walk mode; `notify` tells the page (the walk ended from here: Esc, or another camera request). */
  private endWalk(notify: boolean) {
    const walk = this.walk;
    if (!walk) return;
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.onBlur);
    this.walk = null;
    this.fingers.clear();
    this.enterRoom(false);
    // The orbit target is where the walker was looking, so the flight out starts from the walker's view.
    if (!this.flight) this.controls.target.copy(this.lookPoint(walk));
    this.controls.enabled = true;
    if (notify) this.options.onWalkEnd?.();
  }

  /** Moves and turns the walker for the keys and buttons held; true while anything is held. */
  private stepWalk(walk: WalkState): boolean {
    const now = performance.now();
    const dt = Math.min(0.1, (now - walk.last) / 1000);
    walk.last = now;
    const has = (keys: Set<string>) => [...walk.keys].some((k) => keys.has(k));
    const move = Math.max(-1, Math.min(1, (has(KEY_FORWARD) ? 1 : 0) - (has(KEY_BACK) ? 1 : 0) + walk.pad.move));
    const turn = Math.max(-1, Math.min(1, (has(KEY_RIGHT) ? 1 : 0) - (has(KEY_LEFT) ? 1 : 0) + walk.pad.turn));
    if (move || turn) walk.tour = null;
    if (walk.tour) return this.stepTour(walk, walk.tour, dt);
    if (!move && !turn) return false;
    // Turning right turns the heading away from +x (see startWalk).
    walk.yaw -= turn * TURN_SPEED * dt;
    if (move) {
      const step = move * (walk.keys.has("Shift") ? RUN_SPEED : WALK_SPEED) * dt;
      const next = walk.move(walk.x, walk.z, Math.sin(walk.yaw) * step, Math.cos(walk.yaw) * step);
      walk.x = next.x;
      walk.z = next.z;
    }
    return true;
  }

  /** Follows the guided walk: heads for the next point, turning smoothly towards it. */
  private stepTour(walk: WalkState, tour: NonNullable<WalkState["tour"]>, dt: number): boolean {
    let budget = TOUR_SPEED * dt;
    while (budget > 0 && tour.next < tour.points.length) {
      const target = tour.points[tour.next];
      const dx = target.x - walk.x;
      const dz = target.z - walk.z;
      const distance = Math.hypot(dx, dz);
      if (distance <= budget) {
        walk.x = target.x;
        walk.z = target.z;
        budget -= distance;
        tour.next += 1;
        continue;
      }
      walk.x += (dx / distance) * budget;
      walk.z += (dz / distance) * budget;
      budget = 0;
    }
    // Look where the walk goes next (a little ahead), turning no faster than a person would.
    const ahead = tour.points[Math.min(tour.next, tour.points.length - 1)];
    if (Math.hypot(ahead.x - walk.x, ahead.z - walk.z) > 0.05) {
      const wanted = Math.atan2(ahead.x - walk.x, ahead.z - walk.z);
      const diff = Math.atan2(Math.sin(wanted - walk.yaw), Math.cos(wanted - walk.yaw));
      const maxTurn = TURN_SPEED * 1.5 * dt;
      walk.yaw += Math.max(-maxTurn, Math.min(maxTurn, diff));
    }
    walk.pitch = 0;
    if (tour.next >= tour.points.length) walk.tour = null;
    return true;
  }

  private readonly onKeyDown = (event: KeyboardEvent) => {
    const walk = this.walk;
    if (!walk || event.ctrlKey || event.metaKey || event.altKey || typingIn(event.target)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      this.stopWalk();
      this.options.onWalkEnd?.();
      return;
    }
    if (ZOOM_KEYS[event.key]) {
      event.preventDefault();
      this.zoomBy(ZOOM_KEYS[event.key]);
      return;
    }
    const used = KEY_FORWARD.has(event.key) || KEY_BACK.has(event.key) || KEY_LEFT.has(event.key) || KEY_RIGHT.has(event.key) || event.key === "Shift";
    if (!used) return;
    // Arrow keys would scroll the page otherwise.
    event.preventDefault();
    if (!walk.keys.has(event.key)) {
      walk.keys.add(event.key);
      walk.last = performance.now();
      this.requestRender();
    }
  };

  private readonly onKeyUp = (event: KeyboardEvent) => {
    const walk = this.walk;
    if (!walk) return;
    walk.keys.delete(event.key);
    // Releasing Shift before the letter leaves "W" or "w" held: drop both spellings.
    if (event.key.length === 1) {
      walk.keys.delete(event.key.toLowerCase());
      walk.keys.delete(event.key.toUpperCase());
    }
  };

  private readonly onMoved = () => {
    this.whole = false;
    // The opening is only to be looked at: whoever takes hold of the hall has it at once.
    if (!this.flight?.opening) return;
    this.flight = null;
    this.setRise(1);
  };

  private readonly onBlur = () => {
    this.walk?.keys.clear();
  };

  /** A three-quarter view from the bottom of the plan, as close as fits everything that stands in the hall. */
  private overview() {
    const floor = this.data ? usedFloor(this.data.scene) : { x: 0, z: 0, width: this.size, depth: this.size };
    const { position, targetZ } = frameHall({ width: floor.width, depth: floor.depth, height: BOOTH_HEIGHT }, { fov: HALL_FOV, aspect: this.camera.aspect });
    return { pos: new Vector3(floor.x + position.x, position.y, floor.z + position.z), target: new Vector3(floor.x, 0, floor.z + targetZ) };
  }

  /**
   * From straight above (the 2D plan) down to a three-quarter view while the booths rise. Or, the first time a hall is
   * opened, up from the entrance until all of it is in view.
   */
  private opening() {
    const size = this.size;
    this.camera.far = Math.max(500, size * 12);
    this.camera.updateProjectionMatrix();
    const overview = this.overview();
    this.controls.maxDistance = Math.max(30, size * 2.5, overview.pos.distanceTo(overview.target) * 1.1);
    const enters = this.options.animate && !!this.options.fromEntrance;
    if (enters) {
      const { pos, target } = this.beforeEntrance();
      this.camera.position.copy(pos);
      this.controls.target.copy(target);
    } else if (this.options.animate) {
      this.camera.position.set(0, size * 1.25, size * 0.02);
      this.controls.target.set(0, 0, 0);
      this.setRise(0.02);
    }
    this.flyTo(overview.pos, overview.target, enters ? ENTRANCE.seconds : 1.2, !enters);
    if (enters && this.flight) this.flight.opening = true;
    this.whole = true;
  }

  /** Outside the entrance, looking in over the stalls. From behind the hall the way up would turn the picture round, so then the front is taken. */
  private beforeEntrance(): { pos: Vector3; target: Vector3 } {
    const scene = this.data!.scene;
    const floor = usedFloor(scene);
    const gate = scene.elements.find((element) => element.type === "entrance" && element.z > floor.z - floor.depth * 0.2);
    const from = gate ?? { x: floor.x, z: floor.z + floor.depth / 2 };
    const to = new Vector3(floor.x - from.x, 0, floor.z - from.z);
    if (to.lengthSq() < 1) to.set(0, 0, -1);
    to.normalize();
    return {
      pos: new Vector3(from.x, ENTRANCE.height, from.z).addScaledVector(to, -ENTRANCE.back),
      target: new Vector3(from.x, 0.8, from.z).addScaledVector(to, Math.min(ENTRANCE.ahead, this.size * 0.6)),
    };
  }

  private flyTo(pos: Vector3, target: Vector3, duration: number, rise = false) {
    this.clearHover();
    this.whole = false;
    if (!this.options.animate) {
      this.camera.position.copy(pos);
      this.controls.target.copy(target);
      this.setRise(1);
      // While walking the orbit controls are off (they would hold the camera 3 m away from what it looks at).
      if (this.walk) this.camera.lookAt(target);
      else this.controls.update();
      this.requestRender();
      return;
    }
    // A new flight that interrupts the opening finishes raising the booths on the way.
    const stillRising = rise || this.rising.scale.y < 1;
    this.flight = { fromPos: this.camera.position.clone(), toPos: pos, fromTarget: this.controls.target.clone(), toTarget: target, start: performance.now(), duration, rise: stillRising, riseFrom: this.rising.scale.y };
    this.requestRender();
  }

  private setRise(scale: number) {
    this.rising.scale.y = scale;
    this.renderer.shadowMap.needsUpdate = true;
    // Everything of the booths but their floors.
    for (const { mesh } of this.pickables.slice(1)) mesh.scale.y = scale;
    for (const group of this.dressing) group.scale.y = scale;
  }

  private buildStatics(data: HallData) {
    this.world.remove(this.statics);
    this.retire(this.statics);
    this.statics = new Group();
    this.floorMaterial = finish(new MeshStandardMaterial({ roughness: 1 }), { surface: "carpet", textures: this.surfaces, lamps: this.lamps });
    // As wide as the building, whose walls stand a little outside the plan.
    const [width, depth] = [data.scene.width + ROOM_BEYOND, data.scene.depth + ROOM_BEYOND];
    const floor = new Mesh(new PlaneGeometry(width, depth), this.floorMaterial);
    floor.receiveShadow = true;
    floor.position.y = -0.005;
    floor.rotation.x = -Math.PI / 2;
    this.room = this.buildRoom(data);
    this.statics.add(floor, this.room);
    this.pickableElements = [];
    this.pillars = [];
    const { list } = this.placesFor(data.scene);
    const pieces: Array<{ piece: Piece; tint: RGB }> = [];
    data.scene.elements.forEach((element, i) => {
      const look = data.elements[i];
      if (!look) return;
      if (element.type === "aisle") pieces.push({ piece: { ...element, shape: "mat", tint: "soft", y: 0.003, height: 0.006 }, tint: this.tintOf("soft", look) });
      const place = list[i];
      if (!place) return;
      const tinted = place.pieces.map((piece) => ({ piece, tint: this.tintOf(piece.tint, look) }));
      if (element.type === "pillar") {
        const mesh = this.pieceMeshes(tinted);
        this.pillars.push(mesh);
        this.statics.add(mesh);
        return;
      }
      pieces.push(...tinted);
      if (!look.selectable) return;
      // What it is made of is drawn with everything else, so unseen boxes in the same place take the press.
      const press = (size: [number, number, number], at: [number, number, number], turn: number) => {
        const box = new Mesh(new BoxGeometry(...size));
        box.position.set(...at);
        box.rotation.y = turn;
        box.visible = false;
        this.statics.add(box);
        this.pickableElements.push({ object: box, index: i });
      };
      press([element.width, 0.6, element.depth], [element.x, 0.3, element.z], element.rotationY);
      if (place.sign) press([place.sign.width, Math.max(place.sign.width / 6, element.type === "stage" ? place.sign.width * 0.4 : 0), 0.2], [place.sign.x, place.sign.y, place.sign.z], place.sign.yaw);
    });
    this.statics.add(this.pieceMeshes(pieces));
    const stands = pieces.flatMap(({ piece }) => standsOn(piece) ?? []);
    const pillars = data.scene.elements.filter((element) => element.type === "pillar");
    const edges = [...[...stands, ...pillars].map((at) => softEdge(at, SOFT_EDGE.thing, 0.024)), ...data.scene.booths.map((booth) => softEdge(booth, SOFT_EDGE.stall))];
    this.statics.add(this.softShadows(edges));
    this.enterRoom(!!this.walk);
    this.world.add(this.statics);
  }

  private placesFor(scene: HallScene) {
    if (this.places?.scene !== scene) {
      this.places = {
        scene,
        list: placesOf(scene),
        rows: scene.elements.flatMap((element) => (element.type === "stage" ? [audience(scene, element)] : [])),
      };
    }
    return this.places;
  }

  private tintOf(tint: Tint, look?: { fill: RGB; edge: RGB }): RGB {
    if (tint === "soft") return look ? mix(look.fill, look.edge, 0.3) : this.data!.sky;
    if (tint === "fill" || tint === "edge") return look?.[tint] ?? this.data!.sky;
    return this.data!.room.things[tint];
  }

  /** All pieces of one kind in one mesh. `aside`: loose things that make room for a walker. */
  private pieceMeshes(pieces: Array<{ piece: Piece; tint: RGB }>, aside = 0): Group {
    const group = new Group();
    for (const shape of Object.keys(SHAPES) as Shape[]) {
      const these = pieces.filter(({ piece }) => piece.shape === shape);
      if (these.length === 0) continue;
      const material = new MeshStandardMaterial({ roughness: shape === "box" ? 0.7 : 0.85, side: shape === "leaf" ? DoubleSide : FrontSide });
      const surface = shape === "mat" ? "carpet" : shape === "deck" ? "boards" : undefined;
      finish(material, { surface, textures: this.surfaces, aside, lamps: surface && this.lamps });
      const mesh = instancedBoxes(these.map(({ piece }) => piece), these.map(({ tint }) => tint), material, SHAPES[shape]());
      mesh.receiveShadow = true;
      mesh.castShadow = shape !== "mat";
      group.add(mesh);
    }
    return group;
  }

  private softShadows(edges: Box[]): InstancedMesh {
    const flat = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const mesh = instancedBoxes(edges, [], shadowMaterial(colour(mix(this.data!.room.things.dark, BLACK, 0.7))), flat);
    // Under the stall numbers, which are see-through as well.
    mesh.renderOrder = -1;
    mesh.userData.extra = true;
    return mesh;
  }

  /** Leaves out what a slow device cannot draw fast enough, or puts it back. */
  private lighten() {
    this.world.traverse((object) => {
      const { extra, everyone } = object.userData;
      if (extra) object.visible = !this.simple;
      if (everyone) (object as InstancedMesh).count = this.simple ? Math.ceil(everyone / 2) : everyone;
    });
  }

  private buildBooths(data: HallData) {
    this.world.remove(this.boothsGroup);
    this.retire(this.boothsGroup);
    this.boothsGroup = new Group();
    const { scene, booths } = data;

    const floors = instancedBoxes(
      scene.booths.map((b) => ({ ...b, y: FLOOR_TILE / 2, height: FLOOR_TILE })),
      booths.map((b) => b.floor),
      finish(new MeshStandardMaterial({ roughness: 0.85 }), { surface: "carpet", textures: this.surfaces, lamps: this.lamps })
    );
    const wallBoxes: Box[] = [];
    const wallColours: RGB[] = [];
    const wallOwners: number[] = [];
    scene.booths.forEach((booth, i) => {
      const height = booths[i]?.raised ? BOOTH_HEIGHT : LOW_WALL;
      for (const wall of booth.walls) {
        wallBoxes.push({ ...wall, y: height / 2, height });
        wallColours.push(booths[i]?.wall ?? [1, 1, 1]);
        wallOwners.push(i);
      }
    });
    const walls = instancedBoxes(wallBoxes, wallColours, finish(new MeshStandardMaterial({ roughness: 0.6 }), { surface: "panels", textures: this.surfaces, laid: "wall", lamps: this.lamps }));
    const standing = standingBoxes(data);
    const furniture = instancedBoxes(standing.map((s) => s.box), standing.map((s) => s.colour), new MeshStandardMaterial({ roughness: 0.6 }));
    for (const mesh of [floors, walls, furniture]) mesh.receiveShadow = true;
    walls.castShadow = furniture.castShadow = true;
    walls.scale.y = furniture.scale.y = this.rising.scale.y;
    this.boothsGroup.add(floors, walls, furniture);
    // The rented frame of every stall that stands up, and the table and plant of an exhibitor who designed nothing.
    // Where the floors show a measurement nothing is put on them.
    const frames = scene.booths.flatMap((booth, i) => (booths[i]?.raised ? stallFrame(booth) : []));
    const props = scene.booths.flatMap((booth, i) => (data.people && booths[i]?.raised && booths[i].counter && !booths[i].design ? stallProps(booth, i) : []));
    const [frame, prop] = [frames, props].map((pieces) => this.pieceMeshes(pieces.map((piece) => ({ piece, tint: this.tintOf(piece.tint) }))));
    this.dressing = [frame, prop];
    for (const group of this.dressing) group.scale.y = this.rising.scale.y;
    this.boothsGroup.add(frame, prop);
    prop.userData.extra = true;
    const inStalls = [...wallBoxes.map((wall, i) => (booths[wallOwners[i]]?.raised ? wall : null)), ...standing.map(({ box }) => (box.y - box.height / 2 < 0.02 ? box : null)), ...props.map(standsOn)];
    this.boothsGroup.add(this.softShadows(inStalls.flatMap((at) => (at ? [softEdge(at, SOFT_EDGE.thing, FLOOR_TILE + 0.004)] : []))));
    this.pickables = [
      { mesh: floors, owners: scene.booths.map((_, i) => i) },
      { mesh: walls, owners: wallOwners },
      { mesh: furniture, owners: standing.map((s) => s.owner) },
    ];

    scene.booths.forEach((b, i) => {
      const rim = booths[i]?.outline;
      if (!rim) return;
      const mesh = new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial({ color: colour(rim), toneMapped: false }));
      mesh.position.set(b.x, 0.015, b.z);
      mesh.rotation.y = b.rotationY;
      mesh.scale.set(b.width + 0.4, 0.03, b.depth + 0.4);
      this.boothsGroup.add(mesh);
    });
    this.world.add(this.boothsGroup);
  }

  /** The sun over the whole hall, so that every stall has a shadow. */
  private aimSun() {
    const reach = this.size * 0.75;
    this.sun.position.set(0.3, 1.1, 0.38).multiplyScalar(this.size);
    const { camera } = this.sun.shadow;
    [camera.left, camera.right, camera.top, camera.bottom, camera.near, camera.far] = [-reach, reach, reach, -reach, 0.1, this.size * 2.5];
    camera.updateProjectionMatrix();
  }

  /** Walls, a ceiling with beams, and rows of lamps. */
  private buildRoom({ scene, room }: HallData): Group {
    const group = new Group();
    // Wider than the plan, whose stalls often stand right at its edge.
    const [width, depth] = [scene.width + ROOM_BEYOND, scene.depth + ROOM_BEYOND];
    const paint = (tint: RGB) => new MeshStandardMaterial({ color: colour(tint), side: BackSide, roughness: 1 });
    const [wall, ceiling, open] = [finish(paint(room.wall), { surface: "panels", textures: this.surfaces, laid: "wall" }), paint(room.ceiling), new MeshBasicMaterial({ visible: false })];
    // Pale up to the height of the lamps, dark above: how a hall hides its roof. A box's faces: x, x, top, bottom, z, z.
    const lower = new Mesh(new BoxGeometry(width, ROOM_HEIGHT * WALL_SHARE, depth), [wall, wall, open, open, wall, wall]);
    lower.position.y = (ROOM_HEIGHT * WALL_SHARE) / 2 - 0.05;
    const upper = new Mesh(new BoxGeometry(width + 0.2, ROOM_HEIGHT, depth + 0.2), [ceiling, ceiling, ceiling, open, ceiling, ceiling]);
    upper.position.y = ROOM_HEIGHT / 2;
    group.add(lower, upper);
    const beams: Box[] = [];
    const lamps: Box[] = [];
    const wires: Box[] = [];
    const rows = Math.min(24, Math.max(1, Math.round(depth / LAMPS_EVERY)));
    const columns = Math.min(24, Math.max(1, Math.round(width / LAMPS_EVERY)));
    placeLamps(this.lamps, width, depth, columns, rows);
    for (let row = 0; row < rows; row += 1) {
      const z = ((row + 0.5) / rows - 0.5) * depth;
      beams.push({ x: 0, y: ROOM_HEIGHT - 0.7, z, width, height: 0.35, depth: 0.2, rotationY: 0 });
      beams.push({ x: 0, y: ROOM_HEIGHT - 1.05, z, width, height: 0.06, depth: 0.12, rotationY: 0 });
      for (let column = 0; column < columns; column += 1) {
        const x = ((column + 0.5) / columns - 0.5) * width;
        lamps.push({ x, y: ROOM_HEIGHT - 1.4, z, width: 1.8, height: 0.06, depth: 0.32, rotationY: 0 });
        beams.push({ x, y: ROOM_HEIGHT - 1.34, z, width: 1.96, height: 0.12, depth: 0.42, rotationY: 0 });
        for (const end of [-0.8, 0.8]) wires.push({ x: x + end, y: ROOM_HEIGHT - 1.2, z, width: 0.02, height: 0.3, depth: 0.02, rotationY: 0 });
      }
    }
    group.add(
      instancedBoxes([...beams, ...wires], [...beams, ...wires].map(() => room.beam), new MeshStandardMaterial({ roughness: 0.8 })),
      instancedBoxes(lamps, lamps.map(() => room.lamp), new MeshBasicMaterial({ toneMapped: false }))
    );
    return group;
  }

  /** The building is there for someone who walks in it; from above it would hide the stalls. */
  private enterRoom(inside: boolean) {
    if (this.room) this.room.visible = inside;
    const light = inside ? LAMPLIGHT : DAYLIGHT;
    this.sun.intensity = light.sun;
    this.hemisphere.intensity = light.around;
    // A walker sees people from close by.
    this.crowd?.traverse((part) => {
      const { near, far } = part.userData;
      if (near) (part as Mesh).geometry = inside ? near : far;
    });
    this.lamps.strength.value = inside ? LAMP_POOLS : 0;
    for (const pillar of this.pillars) pillar.scale.y = inside ? ROOM_HEIGHT / PILLAR_HEIGHT : 1;
    if (this.floorMaterial && this.data) this.floorMaterial.color = colour(inside ? this.data.room.carpet : mix(this.data.floor, this.data.room.carpet, CARPET_FROM_ABOVE));
  }

  private buildCrowd({ scene, booths, people }: HallData) {
    const taken = booths.map((look) => look.raised && !!look.counter);
    const key = [scene, people, taken.join(), this.way];
    if (this.crowd && key.every((part, i) => part === this.crowdKey[i])) return;
    this.crowdKey = key;
    if (this.crowd) {
      this.rising.remove(this.crowd);
      this.retire(this.crowd);
    }
    this.crowd = new Group();
    this.rising.add(this.crowd);
    if (!people) return;
    // Who stands in the aisles depends on the plan alone, and takes a moment to work out in a large hall.
    if (this.visitors?.scene !== scene) this.visitors = { scene, people: visitorsIn(scene) };
    const { list, rows } = this.placesFor(scene);
    const way = this.way;
    const clear = (spot: Spot) => !way || offTheWay(spot, way);
    // Chairs before a stage are no more on the plan than the people on them, so they come and go together.
    const chairs = rows.flatMap(({ pieces, seats }) => (seats.length ? pieces.filter((_, i) => clear(seats[Math.floor(i / (pieces.length / seats.length))])) : []));
    this.crowd.add(this.pieceMeshes(chairs.map((piece) => ({ piece, tint: this.tintOf(piece.tint) })), STEPS_ASIDE));
    const seats = [...rows.flatMap((row) => row.seats.filter(clear)), ...list.flatMap((place) => place?.seats ?? [])];
    const working = list.flatMap((place) => place?.staff ?? []).map((spot, i): Person => ({ ...spot, look: i * 11 + 4, tall: 0.97, pose: "stand" }));
    const seated = sitting(seats, SEATS_TAKEN);
    const onTheirFeet = this.visitors.people.filter((person) => !seats.some((seat) => Math.hypot(seat.x - person.x, seat.z - person.z) < 0.7));
    const everyone = [...onTheirFeet, ...staffIn(scene, (i) => taken[i]), ...working, ...seated];
    if (everyone.length === 0) return;
    const place = new Vector3();
    const size = new Vector3();
    const turn = new Quaternion();
    const matrix = new Matrix4();
    const pick = (from: RGB[], look: number) => colour(from[look % from.length]);
    for (const pose of POSES) {
      for (const long of [false, true]) {
        const these = everyone.filter((person) => person.pose === pose && (person.look % 5 < 2) === long);
        if (these.length === 0) continue;
        const [far, near] = [false, true].map((fine) => figure(pose, long, fine));
        const material = finish(new MeshStandardMaterial({ roughness: 0.9 }), { aside: STEPS_ASIDE, people: true, lamps: this.lamps });
        const mesh = new InstancedMesh<BufferGeometry, MeshStandardMaterial>(this.walk ? near : far, material, these.length);
        const [legs, skin, hair] = [[], [], []] as number[][];
        these.forEach((person, i) => {
          // Some are broader than others.
          const wide = person.tall * (0.94 + ((person.look * 7) % 10) * 0.016);
          mesh.setMatrixAt(i, matrix.compose(place.set(person.x, 0, person.z), turn.setFromAxisAngle(UP, person.yaw), size.set(wide, person.tall, wide)));
          mesh.setColorAt(i, pick(people.clothes, person.look));
          pick(people.legs, person.look >> 1).toArray(legs, i * 3);
          pick(people.skin, person.look >> 2).toArray(skin, i * 3);
          pick(people.hair, person.look >> 3).toArray(hair, i * 3);
        });
        for (const [name, values] of Object.entries({ legs, skin, hair })) {
          const colours = new InstancedBufferAttribute(new Float32Array(values), 3);
          for (const shape of [far, near]) shape.setAttribute(name, colours);
        }
        mesh.computeBoundingSphere();
        mesh.castShadow = true;
        Object.assign(mesh.userData, { everyone: these.length, far, near });
        this.crowd.add(mesh);
      }
    }
    this.crowd.add(this.softShadows([...onTheirFeet, ...chairs.filter((piece) => piece.tint === "seat" && piece.height < 0.1)].map(({ x, z }) => softEdge({ x, z, width: 0.1, depth: 0.1, rotationY: 0 }, SOFT_EDGE.person, 0.03))));
  }

  private buildLabels(data: HallData) {
    const quads = labelQuads(data, this.placesFor(data.scene).list);
    const layoutKey = JSON.stringify([quads.map((q) => [q.x, q.y, q.z, q.width, q.height, q.rotationY, q.flat ? 1 : 0, q.again ?? 0]), data.fontFamily, data.sky]);
    const labelKeys = quads.map((q) => JSON.stringify(q.label));
    if (layoutKey === this.labelsLayoutKey && this.labelAtlases) {
      // Same boards in the same places: repaint only those whose text or colours changed (a selected stall, a preview).
      const changed = labelKeys.flatMap((key, i) => (key === this.labelKeys[i] ? [] : [i]));
      this.labelKeys = labelKeys;
      if (changed.length === 0) return;
      for (const atlas of this.labelAtlases.redraw(changed, quads.map((q) => q.label))) {
        if (this.labelTextures[atlas]) this.labelTextures[atlas].needsUpdate = true;
      }
      return;
    }
    this.labelsLayoutKey = layoutKey;
    this.labelKeys = labelKeys;
    this.cancelLabels?.();
    this.labelAtlases = null;
    this.labelTextures = [];
    this.rising.remove(this.labelsGroup);
    this.retire(this.labelsGroup);
    this.labelsGroup = new Group();
    this.rising.add(this.labelsGroup);
    this.flatLabels = [];
    if (quads.length === 0) return;

    const geometries = buildLabelGeometries(quads);
    this.flatLabels = geometries.flats;
    this.labelFronts = geometries.fronts;
    this.turnFlatLabels();
    const textures: Texture[] = [];
    const drawn = drawAtlases(
      quads.map((q) => q.label),
      data.fontFamily,
      (index) => {
        if (textures[index]) textures[index].needsUpdate = true;
        this.requestRender();
      }
    );
    this.cancelLabels = drawn.cancel;
    this.labelAtlases = drawn;
    this.labelTextures = textures;
    drawn.canvases.forEach((canvas, i) => {
      const texture = new CanvasTexture(canvas);
      texture.colorSpace = SRGBColorSpace;
      texture.anisotropy = 4;
      textures.push(texture);
      const material = new MeshBasicMaterial({ map: texture, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -1 });
      this.labelsGroup.add(new Mesh(geometries.fronts[i], material));
    });
    this.labelsGroup.add(new Mesh(geometries.back, new MeshStandardMaterial({ color: colour(data.sky) })));
  }

  /** The words on exhibitors' screens and banners, drawn again only when one of them changes. */
  private buildPanels(data: HallData) {
    const panels = boothPanels(data);
    const key = panels.length === 0 ? "" : JSON.stringify([panels, data.fontFamily]);
    if (key === this.panelsKey) return;
    this.panelsKey = key;
    this.cancelPanels?.();
    this.cancelPanels = null;
    if (this.panelsMesh) {
      this.rising.remove(this.panelsMesh);
      this.retire(this.panelsMesh);
      this.panelsMesh = null;
    }
    if (panels.length === 0) return;
    const { canvas, grid, cancel } = drawPanels(panels.map((p) => p.spec), data.fontFamily, () => {
      texture.needsUpdate = true;
      this.requestRender();
    });
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 4;
    this.cancelPanels = cancel;
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    panels.forEach(({ place }, i) => {
      const cell = panelUv(i, grid);
      quadCorners(place).forEach((v) => pos.push(v.x, v.y, v.z));
      uv.push(cell.u0, cell.v0, cell.u1, cell.v0, cell.u1, cell.v1, cell.u0, cell.v1);
      idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    });
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(pos, 3));
    geometry.setAttribute("uv", new Float32BufferAttribute(uv, 2));
    geometry.setIndex(idx);
    this.panelsMesh = new Mesh(geometry, new MeshBasicMaterial({ map: texture, toneMapped: false }));
    this.rising.add(this.panelsMesh);
  }

  /** The stall numbers on the floors. Filtered-out stalls have none, like their name boards. */
  private buildNumbers(data: HallData) {
    if (this.numbersMesh) {
      this.world.remove(this.numbersMesh);
      this.numbersMesh.geometry.dispose();
      this.numbersMesh = null;
    }
    const numbers = data.scene.booths.flatMap((booth, i): StallNumber[] => {
      const look = data.booths[i];
      return look?.raised && canWrite(look.number?.code) ? [{ ...look.number, booth }] : [];
    });
    if (numbers.length === 0) return;
    // The characters of the whole hall, so filtering does not draw the sheet again.
    const characters = charactersOf(data.booths.map((b) => b.number?.code));
    const key = `${data.fontFamily}/${characters}`;
    if (this.numbersSheet?.key !== key) {
      const { canvas, glyphs } = drawGlyphSheet(characters, data.fontFamily);
      const texture = new CanvasTexture(canvas);
      texture.anisotropy = 4;
      this.numbersMaterial.map?.dispose();
      this.numbersMaterial.map = texture;
      this.numbersSheet = { key, glyphs };
    }
    const geometry = numbersGeometry(numbers, this.numbersSheet.glyphs, (c) => colour(c).toArray() as RGB, this.numbersFrom);
    this.numbersMesh = new Mesh(geometry, this.numbersMaterial);
    this.world.add(this.numbersMesh);
  }

  private buildBackground(data: HallData) {
    const bg = data.background;
    const key = bg ? JSON.stringify([bg, data.scene.width, data.scene.depth]) : "";
    if (key === this.backgroundKey) return;
    this.backgroundKey = key;
    if (this.backgroundMesh) {
      this.world.remove(this.backgroundMesh);
      this.retire(this.backgroundMesh);
      this.backgroundMesh = null;
    }
    if (!bg) return;
    const loader = new TextureLoader();
    loader.setCrossOrigin("anonymous");
    loader.load(
      bg.url,
      (texture) => {
        if (this.disposed || key !== this.backgroundKey) {
          texture.dispose();
          return;
        }
        texture.colorSpace = SRGBColorSpace;
        const image = texture.image as { width: number; height: number };
        const place = backgroundPlacement(bg.fit, image.width / Math.max(1, image.height), data.scene.width, data.scene.depth);
        texture.repeat.set(place.repeatX, place.repeatY);
        texture.offset.set(place.offsetX, place.offsetY);
        const b = Math.min(1.6, Math.max(0.4, bg.brightness / 100));
        const material = new MeshBasicMaterial({
          map: texture,
          transparent: true,
          opacity: Math.min(1, Math.max(0.05, bg.opacity / 100)),
          color: new Color(b, b, b),
          toneMapped: false,
          depthWrite: false,
        });
        const mesh = new Mesh(new PlaneGeometry(place.width, place.depth), material);
        mesh.position.y = 0.003;
        mesh.rotation.x = -Math.PI / 2;
        this.backgroundMesh = mesh;
        this.world.add(mesh);
        this.requestRender();
      },
      undefined,
      // The image host may not allow WebGL to read it; the hall is still complete without it.
      () => undefined
    );
  }

  private resize() {
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (!width || !height) return;
    this.renderer.setSize(width, height, false);
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (this.whole) this.fitAgain();
    this.requestRender();
  }

  /** The picture opens before the page has given it its size, and phones are turned: the whole hall stays in it. */
  private fitAgain() {
    const { pos, target } = this.overview();
    this.controls.maxDistance = Math.max(this.controls.maxDistance, pos.distanceTo(target) * 1.1);
    if (this.flight) {
      this.flight.toPos = pos;
      this.flight.toTarget = target;
      return;
    }
    this.camera.position.copy(pos);
    this.controls.target.copy(target);
    this.controls.update();
  }

  /** Lays the texts on the floor so that they are not upside down from where the hall is looked at. */
  private turnFlatLabels() {
    for (const { quad, atlas, corner } of this.flatLabels) {
      const position = this.labelFronts[atlas].getAttribute("position");
      const turn = upsideDown(quad.rotationY, this.numbersFrom) ? Math.PI : 0;
      quadCorners({ ...quad, rotationY: quad.rotationY + turn }).forEach((v, i) => position.setXYZ(corner + i, v.x, v.y, v.z));
      position.needsUpdate = true;
    }
  }

  /** Turns the stall numbers and floor texts to the viewer. */
  private layNumbers() {
    const looking = this.camera.getWorldDirection(new Vector3());
    this.numbersMaterial.depthTest = -looking.y < NUMBERS_ON_TOP_FROM;
    const side = numbersSide(Math.atan2(-looking.x, -looking.z), this.numbersFrom);
    if (side === this.numbersFrom || !this.data) return;
    this.numbersFrom = side;
    this.buildNumbers(this.data);
    this.turnFlatLabels();
  }

  private readonly onContextLost = () => {
    this.lost = true;
    this.waitForRestore();
  };

  /** three.js has set itself up again; nothing is drawn until somebody asks. */
  private readonly onContextRestored = () => {
    this.renderer.shadowMap.needsUpdate = true;
    this.lost = false;
    window.clearTimeout(this.restoreTimer);
    this.requestRender();
  };

  /** Gives up when the graphics stay away. Only counts while the page is seen: phones give them back on return. */
  private readonly waitForRestore = () => {
    window.clearTimeout(this.restoreTimer);
    if (!this.lost || document.hidden) return;
    this.restoreTimer = window.setTimeout(() => this.options.onLost?.(), RESTORE_WAIT_MS);
  };

  private readonly requestRender = () => {
    if (this.frame || this.disposed) return;
    this.frame = requestAnimationFrame(this.tick);
  };

  /** Sets how many pixels are drawn, only when that changes: it makes the browser give the picture new memory. */
  private drawAt(ratio: number) {
    if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio);
  }

  private readonly sharpen = () => {
    this.sharpness.rest();
    if (this.renderer.getPixelRatio() === this.sharpness.still) return;
    this.drawAt(this.sharpness.still);
    this.requestRender();
  };

  private readonly tick = () => {
    this.frame = 0;
    let again = false;
    const f = this.flight;
    const walk = this.walk;
    const fov = walk ? (Math.atan(Math.tan((WALK_FOV * Math.PI) / 360) / walk.zoom) * 360) / Math.PI : HALL_FOV;
    if (this.camera.fov !== fov) {
      const near = !this.options.animate || Math.abs(fov - this.camera.fov) < 0.1;
      this.camera.near = walk ? 0.1 : 0.5;
      this.camera.fov = near ? fov : this.camera.fov + (fov - this.camera.fov) * 0.25;
      this.camera.updateProjectionMatrix();
      again = true;
    }
    if (f) {
      const t = clamp01((performance.now() - f.start) / (f.duration * 1000));
      const e = easeInOut(t);
      this.camera.position.lerpVectors(f.fromPos, f.toPos, e);
      this.controls.target.lerpVectors(f.fromTarget, f.toTarget, e);
      if (f.rise) this.setRise(f.riseFrom + (1 - f.riseFrom) * easeOut(clamp01((t - 0.15) / 0.85)));
      if (t >= 1) this.flight = null;
      if (walk) {
        this.camera.lookAt(this.controls.target);
        walk.last = performance.now();
      }
      again = true;
    } else if (walk) {
      if (this.stepWalk(walk)) {
        this.clearHover();
        again = true;
      }
      this.camera.position.set(walk.x, EYE_HEIGHT, walk.z);
      this.camera.lookAt(this.lookPoint(walk));
    }
    // With damping the controls keep moving for a moment after a drag ends.
    if (!walk && this.controls.update()) again = true;
    window.clearTimeout(this.sharpenTimer);
    if (again) {
      const now = performance.now();
      const ratio = this.sharpness.frame(now);
      if (this.sharpness.strained && !this.simple) {
        this.simple = tooMuch = true;
        this.lighten();
      }
      this.drawAt(now - this.capturedAt < 1000 ? this.sharpness.still : ratio);
      // A finger that rests ends no movement but stops the frames, so the end is a moment without one.
      this.sharpenTimer = window.setTimeout(this.sharpen, SHARPEN_AFTER_MS);
    } else this.sharpen();
    this.layNumbers();
    // How much nearer than the whole hall, or than a walker's eyes: for tests, which cannot measure a picture.
    this.container.dataset.zoom = (walk ? walk.zoom : this.controls.maxDistance / Math.max(0.1, this.camera.position.distanceTo(this.controls.target))).toFixed(2);
    this.renderer.render(this.world, this.camera);
    this.freeRetired();
    if (again) this.requestRender();
  };

  private pick(event: PointerEvent): number | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const pointer = new Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.pickables.map((p) => p.mesh), false);
    this.boothDistance = hits[0]?.distance ?? Infinity;
    for (const hit of hits) {
      const owners = this.pickables.find((p) => p.mesh === hit.object)?.owners;
      if (owners && hit.instanceId !== undefined) return owners[hit.instanceId] ?? null;
    }
    return null;
  }

  /** The pressable plan element under the ray `pick` just cast, unless a booth stands in front of it. */
  private pickElement(): number | null {
    let nearest = this.boothDistance;
    let found: number | null = null;
    for (const { object, index } of this.pickableElements) {
      const hit = this.raycaster.intersectObject(object, true)[0];
      if (hit && hit.distance < nearest) [nearest, found] = [hit.distance, index];
    }
    return found;
  }

  private readonly onPointerDown = (event: PointerEvent) => {
    this.pointerDown = { x: event.clientX, y: event.clientY };
    if (!this.walk) return;
    this.walk.drag = { x: event.clientX, y: event.clientY };
    this.fingers.set(event.pointerId, this.walk.drag);
    // Outside a walk the orbit controls do this.
    this.renderer.domElement.setPointerCapture(event.pointerId);
  };

  private readonly onPointerCancel = (event: PointerEvent) => {
    this.fingers.delete(event.pointerId);
  };

  /** The wheel and a trackpad pinch. The orbit controls zoom the hall themselves; a walker looks nearer. */
  private readonly onZoomWheel = (factor: number, _x: number, _y: number, pinch: boolean): ZoomAnswer => {
    const furthest = this.walk ? this.walk.zoom <= 1 : this.camera.position.distanceTo(this.controls.target) >= this.controls.maxDistance - 0.01;
    if (factor < 1 && furthest) return null;
    if (!this.walk && !pinch) return false;
    this.zoomBy(1 / factor);
    return true;
  };

  private readonly onPointerUp = (event: PointerEvent) => {
    this.fingers.delete(event.pointerId);
    const down = this.pointerDown;
    this.pointerDown = null;
    if (this.walk) this.walk.drag = null;
    // A drag turns the hall; only a press without movement is a click.
    if (!down || Math.hypot(event.clientX - down.x, event.clientY - down.y) > CLICK_SLOP_PX) return;
    const index = this.pick(event);
    const element = this.pickElement();
    if (element !== null) this.options.onSelectElement?.(element);
    else if (index !== null && this.data?.booths[index]?.selectable) this.options.onSelect(index);
    else if (index === null && this.walk) this.walkToPress(this.walk);
  };

  /** Walks to the floor under the press (the ray `pick` just cast), along the aisles. */
  private walkToPress(walk: WalkState) {
    const spot = this.raycaster.ray.intersectPlane(FLOOR_PLANE, new Vector3());
    if (!walk.pathTo || !spot || Math.hypot(spot.x - walk.x, spot.z - walk.z) > MAX_WALK_TO_METRES) return;
    const points = walk.pathTo({ x: walk.x, z: walk.z }, { x: spot.x, z: spot.z });
    if (points.length < 2) return;
    if (this.options.animate) {
      walk.tour = { points, next: 1 };
      walk.last = performance.now();
    } else {
      // Reduced motion: be there, facing the way the walk ended.
      const end = points[points.length - 1];
      const before = points[points.length - 2];
      walk.tour = null;
      walk.x = end.x;
      walk.z = end.z;
      walk.yaw = Math.atan2(end.x - before.x, end.z - before.z);
      walk.pitch = 0;
    }
    this.requestRender();
  }

  private readonly clearHover = () => {
    if (this.hovered === null) return;
    this.hovered = null;
    this.options.onHover?.(null);
  };

  /** Says which booth the mouse is on, with the point above its middle as the place for its name. */
  private hover(index: number | null) {
    if (index === this.hovered) return;
    const booth = index === null ? undefined : this.data?.scene.booths[index];
    if (index === null || !booth || !this.data?.booths[index]?.raised) {
      this.clearHover();
      return;
    }
    this.hovered = index;
    const el = this.renderer.domElement;
    const top = new Vector3(booth.x, BOOTH_HEIGHT, booth.z).project(this.camera);
    this.options.onHover?.({ index, x: ((top.x + 1) / 2) * el.clientWidth, y: ((1 - top.y) / 2) * el.clientHeight });
  }

  private readonly onPointerMove = (event: PointerEvent) => {
    const walk = this.walk;
    const from = this.fingers.get(event.pointerId);
    if (walk && from && this.fingers.size > 1) {
      const to = { x: event.clientX, y: event.clientY };
      const other = [...this.fingers].find(([id]) => id !== event.pointerId)?.[1] ?? to;
      this.fingers.set(event.pointerId, to);
      this.zoomBy(Math.max(1, Math.hypot(from.x - other.x, from.y - other.y)) / Math.max(1, Math.hypot(to.x - other.x, to.y - other.y)));
      // The finger that stays goes on from where it is, and lifting it is no press.
      walk.drag = null;
      this.pointerDown = null;
      return;
    }
    if (from) this.fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (walk?.drag && event.buttons) {
      this.clearHover();
      // Drag to look around, like grabbing the view: drag right to turn left, drag down to look up.
      walk.yaw += ((event.clientX - walk.drag.x) * LOOK_PER_PIXEL) / walk.zoom;
      walk.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, walk.pitch + ((event.clientY - walk.drag.y) * LOOK_PER_PIXEL) / walk.zoom));
      walk.drag = { x: event.clientX, y: event.clientY };
      this.requestRender();
      return;
    }
    if (event.buttons || event.pointerType !== "mouse") return;
    const index = this.pick(event);
    const pressable = this.pickElement() !== null || (index !== null && this.data?.booths[index]?.selectable);
    this.renderer.domElement.style.cursor = pressable ? "pointer" : "";
    // Mid-flight the name would be placed for a view that is already gone.
    if (!this.flight) this.hover(index);
  };
}
