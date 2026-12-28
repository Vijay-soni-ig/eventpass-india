import {
  AdditiveBlending,
  BackSide,
  BoxGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  HemisphereLight,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Scene,
  SphereGeometry,
  SpotLight,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
  type BufferGeometry,
  type Material,
} from "three";
import { DrawSharpness } from "@/components/floorplan/three/drawSharpness";
import { figure, type Pose } from "@/components/floorplan/three/figures";
import { finish, lampLight, placeLamps, Surfaces, type Surface } from "@/components/floorplan/three/surfaces";
import type { RGB } from "@/components/floorplan/three/themeColours";
import { listenForZoom } from "@/lib/zoomWheel";
import { BALCONY_FROM, distanceToStage, EYE_ABOVE_FLOOR, lookFrom, screenSize, type HallSeat, type SeatHall } from "@/lib/seatView";

/** Draws the hall as seen from one seat with plain three.js, and only when something changes. SeatView3D.tsx owns one. */

export interface SeatViewColours {
  floor: RGB;
  wall: RGB;
  step: RGB;
  seat: RGB;
  stage: RGB;
  curtain: RGB;
  /** Pillars, rails and walls in the hall. */
  thing: RGB;
  screen: RGB;
  performer: RGB;
  /** What people wear, and their hair and skin: in the dark hall for the audience, as they are on the lit stage. */
  audience: { clothes: RGB[]; hair: RGB[]; skin: RGB[] };
  person: RGB;
  skin: RGB[];
  light: RGB;
  /** The coloured lamps over the stage. */
  lamps: RGB[];
}

const UP = new Vector3(0, 1, 0);
/** How far a head and body turn from the stage. */
const MAX_TURN = (150 * Math.PI) / 180;
const MAX_TILT = (60 * Math.PI) / 180;
/** Opera glasses bring the stage about this much nearer; more would show nothing new. */
export const MAX_ZOOM = 5;
/** What a double click zooms to. */
const DOUBLE_CLICK_ZOOM = 2.5;
/** Without a new frame for this long the picture stands still and is drawn sharp. */
const SHARPEN_AFTER_MS = 150;
const RESTORE_WAIT_MS = 3000;
/** Free floor between the last seat and the wall, in metres. */
const WALL_GAP = 3;
const SLAB = 0.35;

/** Folds of a curtain, in metres. */
const FOLD = { every: 0.42, deep: 0.09 };
/** The dim lamps in a theatre's ceiling: how far apart, and how much brighter the carpet is under them. */
const HOUSE_LAMPS = { every: 4, pools: 0.16 };

const clamp = (value: number, limit: number) => Math.min(limit, Math.max(-limit, value));
const colour = (c: RGB) => new Color().setRGB(c[0], c[1], c[2], SRGBColorSpace);
const paint = (c: RGB, roughness = 0.9) => new MeshStandardMaterial({ color: colour(c), roughness });

/** A theatre chair's back of one metre each way: hollow towards the sitter, with a rounded top. */
function chairBack(): BufferGeometry {
  const back = new BoxGeometry(1, 1, 1, 4, 2, 1);
  const at = back.attributes.position;
  for (let i = 0; i < at.count; i += 1) {
    const [x, y] = [at.getX(i), at.getY(i)];
    if (y > 0) at.setY(i, y - 0.9 * x * x * y);
    at.setZ(i, at.getZ(i) - 5 * x * x);
  }
  back.computeVertexNormals();
  return back;
}

/** A part of every seat: its middle and size, in the seat's own space (x to its right, y up from its floor, z to its back). */
interface Part { x: number; y: number; z: number; width: number; height: number; depth: number }

export class SeatViewRenderer {
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(60, 1, 0.05, 1000);
  private sharpness: DrawSharpness;
  private frame = 0;
  private settle = 0;
  private lostTimer = 0;
  private hall: SeatHall | null = null;
  private seat: HallSeat | null = null;
  private readonly surfaces = new Surfaces();
  private readonly lamps = lampLight();
  private people: InstancedMesh[] = [];
  private withPeople = false;
  private turn = 0;
  private tilt = 0;
  /** 1 is what the eyes see from the seat; more brings the stage nearer, as opera glasses do. */
  private zoom = 1;
  private stopZoomWheel: () => void;
  /** Fingers on the picture, or the mouse while its button is down. */
  private fingers = new Map<number, { x: number; y: number }>();
  private resize: ResizeObserver;

  constructor(private canvas: HTMLCanvasElement, private onLost: () => void, private onZoom: (zoom: number) => void) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: "low-power" });
    // Nothing in the hall moves, so the shadows on the stage are drawn once for each hall.
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.autoUpdate = false;
    this.sharpness = new DrawSharpness(Math.min(window.devicePixelRatio || 1, 2));
    this.camera.rotation.order = "YXZ";
    for (const [name, listener] of this.listeners) canvas.addEventListener(name, listener);
    this.stopZoomWheel = listenForZoom(canvas, this.onZoomWheel);
    this.resize = new ResizeObserver(() => this.draw());
    this.resize.observe(canvas);
  }

  setHall(hall: SeatHall, colours: SeatViewColours) {
    this.clear();
    this.hall = hall;
    this.build(hall, colours);
    // Someone else buying a seat brings new data; it must not turn the viewer's head.
    if (this.seat) this.seat = hall.seats.find((seat) => seat.id === this.seat?.id) ?? null;
    this.draw();
  }

  /** Sits in a seat, facing the stage. */
  sitDown(seatId: string) {
    this.seat = this.hall?.seats.find((seat) => seat.id === seatId) ?? null;
    this.lookAtStage();
  }

  /** Back to how the view began: facing the stage, as near as the eyes see it. */
  lookAtStage() {
    this.turn = 0;
    this.tilt = 0;
    this.zoomBy(0);
  }

  /** Turns the head: right and up are positive, in radians. */
  look(right: number, up: number) {
    this.turn = clamp(this.turn + right, MAX_TURN);
    this.tilt = clamp(this.tilt + up, MAX_TILT);
    this.draw();
  }

  setPeople(shown: boolean) {
    this.withPeople = shown;
    for (const mesh of this.people) mesh.visible = shown;
    this.draw();
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    window.clearTimeout(this.settle);
    window.clearTimeout(this.lostTimer);
    this.resize.disconnect();
    for (const [name, listener] of this.listeners) this.canvas.removeEventListener(name, listener);
    this.stopZoomWheel();
    this.clear();
    this.surfaces.dispose();
    this.renderer.dispose();
  }

  /** Brings the stage nearer, or lets it go back. What is at the given place on the screen stays there. */
  zoomBy(factor: number, clientX?: number, clientY?: number) {
    const zoom = Math.min(MAX_ZOOM, Math.max(1, this.zoom * factor));
    const { left, top, width, height } = this.canvas.getBoundingClientRect();
    const x = clientX === undefined ? 0 : clientX - left - width / 2;
    const y = clientY === undefined ? 0 : clientY - top - height / 2;
    const before = this.pixelsPerRadian();
    this.zoom = zoom;
    const after = this.pixelsPerRadian();
    this.look(Math.atan(x / before) - Math.atan(x / after), Math.atan(y / after) - Math.atan(y / before));
    this.onZoom(zoom);
  }

  /** How far apart, in the middle of the picture, two things are drawn that lie one radian apart. */
  private pixelsPerRadian() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    // About what a person takes in without turning: 60 degrees up and down, and not less than 60 across on a tall phone.
    const half = width >= height ? Math.PI / 6 : Math.min((85 * Math.PI) / 360, Math.atan((Math.tan(Math.PI / 6) * height) / Math.max(width, 1)));
    return (Math.max(height, 1) / 2 / Math.tan(half)) * this.zoom;
  }

  private onDown = (event: PointerEvent) => {
    this.fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    this.canvas.setPointerCapture(event.pointerId);
  };

  private onMove = (event: PointerEvent) => {
    const from = this.fingers.get(event.pointerId);
    if (!from) return;
    const to = { x: event.clientX, y: event.clientY };
    this.fingers.set(event.pointerId, to);
    const [first, second] = [...this.fingers.values()];
    const other = first === to ? second : first;
    // With two fingers down each moves the hall by half, and the space between them is the zoom.
    const near = this.pixelsPerRadian() * (other ? 2 : 1);
    // The hall follows the finger, as on a street photo.
    this.look((from.x - to.x) / near, (to.y - from.y) / near);
    if (other) this.zoomBy(Math.hypot(to.x - other.x, to.y - other.y) / Math.max(Math.hypot(from.x - other.x, from.y - other.y), 1), (to.x + other.x) / 2, (to.y + other.y) / 2);
  };

  private onUp = (event: PointerEvent) => {
    this.fingers.delete(event.pointerId);
  };

  /** Zoomed all the way out, the wheel scrolls the dialog again. */
  private onZoomWheel = (factor: number, clientX: number, clientY: number) => {
    if (factor < 1 && this.zoom === 1) return null;
    this.zoomBy(factor, clientX, clientY);
    return true;
  };

  private onDoubleClick = (event: MouseEvent) => this.zoomBy(this.zoom > 1 ? 0 : DOUBLE_CLICK_ZOOM, event.clientX, event.clientY);

  private onContextLost = (event: Event) => {
    event.preventDefault();
    this.lostTimer = window.setTimeout(this.onLost, RESTORE_WAIT_MS);
  };

  private onContextRestored = () => {
    window.clearTimeout(this.lostTimer);
    this.draw();
  };

  private listeners = Object.entries({
    pointerdown: this.onDown, pointermove: this.onMove, pointerup: this.onUp, pointercancel: this.onUp,
    dblclick: this.onDoubleClick,
    webglcontextlost: this.onContextLost, webglcontextrestored: this.onContextRestored,
  }) as Array<[string, EventListener]>;

  private draw() {
    if (this.frame) return;
    this.frame = requestAnimationFrame((now) => {
      this.frame = 0;
      this.render(this.sharpness.frame(now));
      window.clearTimeout(this.settle);
      this.settle = window.setTimeout(() => {
        this.sharpness.rest();
        this.render(this.sharpness.still);
      }, SHARPEN_AFTER_MS);
    });
  }

  private render(ratio: number) {
    const { hall, seat, canvas, camera } = this;
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!hall || !seat || width === 0 || height === 0) return;
    if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.fov = (Math.atan(height / 2 / this.pixelsPerRadian()) * 360) / Math.PI;
    // Zoomed in, one looks past the heads close by, which would fill the picture. A pillar or rail is never looked past.
    camera.near = hall.things.length ? 0.05 : Math.max(0.05, Math.min((this.zoom - 1) * 1.5, distanceToStage(seat, hall.stage) / 2));
    camera.updateProjectionMatrix();
    const facing = lookFrom(seat, hall.stage);
    camera.position.set(seat.x, seat.floor + EYE_ABOVE_FLOOR, seat.z);
    camera.rotation.set(clamp(facing.pitch + this.tilt, Math.PI / 2 - 0.05), facing.yaw - this.turn, 0);
    this.renderer.render(this.scene, camera);
  }

  private clear() {
    this.people = [];
    for (const child of [...this.scene.children]) {
      this.scene.remove(child);
      if (child instanceof Mesh) {
        (child.geometry as BufferGeometry).dispose();
        (child.material as Material).dispose();
        if (child instanceof InstancedMesh) child.dispose();
      }
    }
  }

  private made(tint: RGB, surface: Surface, laid: "floor" | "wall" = "floor") {
    return finish(paint(tint), { surface, textures: this.surfaces, laid, lamps: laid === "floor" ? this.lamps : undefined });
  }

  private box(width: number, height: number, depth: number, x: number, y: number, z: number, tint: RGB) {
    const mesh = new Mesh(new BoxGeometry(width, height, depth), paint(tint));
    mesh.position.set(x, y, z);
    this.scene.add(mesh);
    return mesh;
  }

  /** One mesh with the same part for each seat. */
  private perSeat(seats: HallSeat[], geometry: BufferGeometry, tint: RGB, part: (seat: HallSeat) => Part, material = paint(tint)): InstancedMesh {
    const mesh = new InstancedMesh(geometry, material, seats.length);
    const matrix = new Matrix4();
    const turn = new Quaternion();
    const place = new Vector3();
    const size = new Vector3();
    seats.forEach((seat, i) => {
      const p = part(seat);
      turn.setFromAxisAngle(UP, seat.yaw);
      place.set(p.x, p.y, p.z).applyQuaternion(turn).add(new Vector3(seat.x, seat.floor, seat.z));
      mesh.setMatrixAt(i, matrix.compose(place, turn, size.set(p.width, p.height, p.depth)));
    });
    mesh.computeBoundingSphere();
    this.scene.add(mesh);
    return mesh;
  }

  private build(hall: SeatHall, c: SeatViewColours) {
    const { stage, seats } = hall;
    const front = stage.front ?? { x: 0, z: -1 };
    // The room, large enough for the last row and the highest balcony.
    let [minX, maxX, minZ, maxZ, top] = [stage.x - stage.width / 2, stage.x + stage.width / 2, stage.z - stage.depth / 2, stage.z + stage.depth / 2, 0];
    for (const seat of seats) {
      minX = Math.min(minX, seat.x);
      maxX = Math.max(maxX, seat.x);
      minZ = Math.min(minZ, seat.z);
      maxZ = Math.max(maxZ, seat.z);
      top = Math.max(top, seat.floor);
    }
    for (const thing of hall.things) {
      const reach = Math.hypot(thing.width, thing.depth) / 2;
      minX = Math.min(minX, thing.x - reach);
      maxX = Math.max(maxX, thing.x + reach);
      minZ = Math.min(minZ, thing.z - reach);
      maxZ = Math.max(maxZ, thing.z + reach);
    }
    const screen = screenSize(stage);
    const ceiling = Math.max(top + 4.5, stage.elevation + 6, stage.isScreen ? screen.bottom + screen.height + 1 : 0);
    const [roomX, roomZ] = [maxX - minX + WALL_GAP * 2, maxZ - minZ + WALL_GAP * 2];
    placeLamps(this.lamps, roomX, roomZ, Math.max(1, Math.round(roomX / HOUSE_LAMPS.every)), Math.max(1, Math.round(roomZ / HOUSE_LAMPS.every)));
    this.lamps.strength.value = HOUSE_LAMPS.pools;
    const roomWall = this.made(c.wall, "panels", "wall");
    roomWall.side = BackSide;
    const room = new Mesh(new BoxGeometry(roomX, ceiling, roomZ), roomWall);
    room.position.set((minX + maxX) / 2, ceiling / 2, (minZ + maxZ) / 2);
    const floor = new Mesh(new PlaneGeometry(roomX, roomZ), this.made(c.floor, "carpet"));
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(room.position.x, 0.01, room.position.z);
    this.scene.add(room, floor);

    this.addLights(hall, front, ceiling, c);
    const height = Math.max(stage.elevation, 0.05);
    const boards = this.box(stage.width, height, stage.depth, stage.x, height / 2, stage.z, c.stage);
    boards.receiveShadow = true;
    boards.material = this.made(c.stage, "boards");
    if (stage.isScreen) this.addScreen(hall, screen, c);
    else this.addPerformers(hall, front, c);
    if (stage.front && !stage.isScreen) {
      const across = front.x !== 0;
      const back = (across ? stage.width : stage.depth) / 2 + 0.1;
      const wide = (across ? stage.depth : stage.width) * 1.04;
      const tall = ceiling - stage.elevation;
      // The curtain hangs behind the stage only: nothing is drawn that could hide the stage and isn't in the hall.
      const geometry = new PlaneGeometry(wide, tall, Math.min(400, Math.ceil((wide / FOLD.every) * 6)), 1);
      const at = geometry.attributes.position;
      for (let i = 0; i < at.count; i += 1) at.setZ(i, Math.sin((at.getX(i) / FOLD.every) * Math.PI * 2) * FOLD.deep);
      geometry.computeVertexNormals();
      const curtain = new Mesh(geometry, paint(c.curtain));
      curtain.position.set(stage.x + front.x * back, stage.elevation + tall / 2, stage.z + front.z * back);
      curtain.rotation.y = Math.atan2(-front.x, -front.z);
      this.scene.add(curtain);
    }

    for (const thing of hall.things) {
      const tall = Math.min(thing.height, ceiling - thing.bottom);
      if (tall > 0) this.box(thing.width, tall, thing.depth, thing.x, thing.bottom + tall / 2, thing.z, c.thing).rotation.y = thing.yaw;
    }

    this.addSeats(hall, c);
  }

  /** The hall is dim and the stage is bright, as during a show. */
  private addLights(hall: SeatHall, front: { x: number; z: number }, ceiling: number, c: SeatViewColours) {
    const { stage } = hall;
    this.scene.add(new HemisphereLight(colour(c.light), colour(c.floor), 0.9));
    // The light that comes back from the stage and the side lamps gives the chairs their shape.
    const glow = new DirectionalLight(colour(c.light), 0.7);
    glow.position.set(front.x * 3 + front.z * 2, 3, front.z * 3 + front.x * 2);
    this.scene.add(glow);
    const wide = Math.max(stage.width, stage.depth);
    const spot = (tint: RGB, strength: number, x: number, y: number, z: number, toX: number, toZ: number, angle: number) => {
      const light = new SpotLight(colour(tint), strength, 0, angle, 0.6, 0);
      light.position.set(x, y, z);
      light.target.position.set(toX, stage.elevation, toZ);
      this.scene.add(light, light.target);
      return light;
    };
    // From over the first rows; it lights the stage and everyone on it.
    const [off, up] = [wide * 0.6 + 2, stage.elevation + wide * 0.6 + 4];
    const main = spot(c.light, stage.isScreen ? 0.6 : 3.2, stage.x - front.x * off, up, stage.z - front.z * off, stage.x, stage.z, Math.min(1, Math.atan((wide * 0.62) / Math.hypot(off, up)) + 0.12));
    main.castShadow = !stage.isScreen;
    main.shadow.mapSize.set(1024, 1024);
    main.shadow.bias = -0.002;
    this.renderer.shadowMap.needsUpdate = true;
    if (stage.isScreen) return;
    // Coloured lamps over the back of the stage, with their beams in the haze.
    const across = front.x !== 0 ? stage.depth : stage.width;
    const deep = (front.x !== 0 ? stage.width : stage.depth) * 0.15;
    const lampY = ceiling - 0.4;
    c.lamps.forEach((tint, i) => {
      const at = ((i + 0.5) / c.lamps.length - 0.5) * across * 0.9;
      const [x, z] = [stage.x + front.z * at + front.x * deep, stage.z + front.x * at + front.z * deep];
      const [toX, toZ] = [x - front.z * at * 0.5 - front.x * deep, z - front.x * at * 0.5 - front.z * deep];
      spot(tint, 2.2, x, lampY, z, toX, toZ, 0.24);
      const from = new Vector3(x, lampY, z);
      const beam = new Vector3(toX, stage.elevation, toZ).sub(from);
      const long = beam.length();
      const cone = new Mesh(
        new CylinderGeometry(0.06, long * 0.17, long, 32, 1, true),
        new MeshBasicMaterial({ color: colour(tint), transparent: true, opacity: 0.07, blending: AdditiveBlending, depthWrite: false, side: DoubleSide }),
      );
      cone.position.copy(from).addScaledVector(beam, 0.5);
      cone.quaternion.setFromUnitVectors(UP, beam.normalize().negate());
      this.scene.add(cone);
    });
  }

  private addScreen(hall: SeatHall, size: ReturnType<typeof screenSize>, c: SeatViewColours) {
    const { stage } = hall;
    const across = stage.front !== null && stage.front.x !== 0;
    const frame = this.box(across ? 0.1 : size.width + 0.3, size.height + 0.3, across ? size.width + 0.3 : 0.1, stage.x, size.bottom + size.height / 2, stage.z, c.curtain);
    // A screen shines by itself, so no light falls on it.
    const picture = new Mesh(new BoxGeometry(across ? 0.14 : size.width, size.height, across ? size.width : 0.14), new MeshBasicMaterial({ color: colour(c.screen) }));
    picture.position.copy(frame.position);
    this.scene.add(picture);
  }

  /** Three grown-ups on the stage show how large a performer looks from here. */
  private addPerformers(hall: SeatHall, front: { x: number; z: number }, c: SeatViewColours) {
    const { stage } = hall;
    const wide = front.x !== 0 ? stage.depth : stage.width;
    const yaw = Math.atan2(-front.x, -front.z);
    (wide > 4 ? [-0.25, 0, 0.25] : [0]).forEach((at, i) => {
      const shape = figure((["talk", "stand", "talk"] as Pose[])[i], i === 1, true);
      const mesh = new InstancedMesh(shape, finish(new MeshStandardMaterial({ roughness: 0.9 }), { people: true }), 1);
      mesh.setColorAt(0, colour(c.performer));
      for (const [name, tint] of Object.entries({ legs: c.person, hair: c.person, skin: c.skin[i % c.skin.length] })) shape.setAttribute(name, new InstancedBufferAttribute(new Float32Array(colour(tint).toArray()), 3));
      mesh.setMatrixAt(0, new Matrix4().makeRotationY(yaw + (1 - i) * 0.35).setPosition(stage.x + front.z * wide * at, stage.elevation, stage.z + front.x * wide * at));
      mesh.castShadow = true;
      this.scene.add(mesh);
    });
  }

  private addSeats(hall: SeatHall, c: SeatViewColours) {
    const { seats, seatGap, rowGap } = hall;
    const width = Math.min(seatGap * 0.88, 0.62);
    const cube = () => new BoxGeometry();
    // What the seat stands on. A balcony is a slab in the air: from below one sees its underside.
    const raised = seats.filter((seat) => seat.floor > 0.02);
    this.perSeat(raised, cube(), c.step, (seat) => {
      const thick = seat.floor >= BALCONY_FROM ? SLAB : seat.floor;
      return { x: 0, y: -thick / 2, z: 0, width: seatGap * 1.02, height: thick, depth: rowGap * 1.02 };
    }, this.made(c.step, "carpet"));
    const depth = Math.min(0.45, rowGap * 0.6);
    this.perSeat(seats, cube(), c.seat, () => ({ x: 0, y: 0.4, z: 0, width, height: 0.1, depth }), this.made(c.seat, "cloth", "wall"));
    this.perSeat(seats, chairBack(), c.seat, () => ({ x: 0, y: 0.62, z: depth / 2, width, height: 0.55, depth: 0.08 }), this.made(c.seat, "cloth", "wall"));
    this.perSeat(seats, cube(), c.step, () => ({ x: 0, y: 0.18, z: 0, width: width * 0.25, height: 0.36, depth: depth * 0.5 }));

    // Arm rests.
    for (const side of [-0.5, 0.5]) this.perSeat(seats, cube(), c.step, () => ({ x: side * (width + 0.05), y: 0.6, z: 0.02, width: 0.05, height: 0.05, depth: depth * 0.8 }));

    // A large hall is thousands of people, so each is drawn a little rougher; a phone has to keep up.
    const round = () => (seats.length > 1500 ? new SphereGeometry(1, 7, 5) : new SphereGeometry(1, 14, 10));
    this.people = [
      this.perSeat(seats, round(), c.audience.hair[0], () => ({ x: 0, y: 1.17, z: 0.075, width: 0.103, height: 0.135, depth: 0.1 })),
      this.perSeat(seats, round(), c.audience.skin[0], () => ({ x: 0, y: 1.15, z: 0.05, width: 0.1, height: 0.13, depth: 0.11 })),
      this.perSeat(seats, round(), c.audience.clothes[0], () => ({ x: 0, y: 0.75, z: 0.05, width: Math.min(0.23, seatGap * 0.45), height: 0.32, depth: 0.14 })),
    ];
    // Nobody next to each other looks the same.
    this.people.forEach((mesh, which) => {
      const tints = [c.audience.hair, c.audience.skin, c.audience.clothes][which].map(colour);
      (mesh.material as MeshStandardMaterial).color.set(1, 1, 1);
      seats.forEach((_, i) => mesh.setColorAt(i, tints[(((i * 7919 + 13) % 997) >> which) % tints.length]));
      mesh.visible = this.withPeople;
    });
  }
}
