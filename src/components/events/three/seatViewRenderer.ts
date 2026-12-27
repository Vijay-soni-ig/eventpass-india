import {
  BackSide,
  BoxGeometry,
  CapsuleGeometry,
  Color,
  DirectionalLight,
  HemisphereLight,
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
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
  type BufferGeometry,
  type Material,
} from "three";
import { DrawSharpness } from "@/components/floorplan/three/drawSharpness";
import type { RGB } from "@/components/floorplan/three/themeColours";
import { BALCONY_FROM, EYE_ABOVE_FLOOR, lookFrom, screenSize, type HallSeat, type SeatHall } from "@/lib/seatView";

/** Draws the hall as seen from one seat with plain three.js, and only when something changes. SeatView3D.tsx owns one. */

export interface SeatViewColours {
  floor: RGB;
  wall: RGB;
  step: RGB;
  seat: RGB;
  stage: RGB;
  backdrop: RGB;
  /** Pillars, rails and walls in the hall. */
  thing: RGB;
  screen: RGB;
  performer: RGB;
  person: RGB;
  skin: RGB;
  light: RGB;
}

const UP = new Vector3(0, 1, 0);
/** How far a head and body turn from the stage. */
const MAX_TURN = (150 * Math.PI) / 180;
const MAX_TILT = (60 * Math.PI) / 180;
const RADIANS_PER_PIXEL = 0.004;
/** Without a new frame for this long the picture stands still and is drawn sharp. */
const SHARPEN_AFTER_MS = 150;
const RESTORE_WAIT_MS = 3000;
/** Free floor between the last seat and the wall, in metres. */
const WALL_GAP = 3;
const SLAB = 0.35;

const clamp = (value: number, limit: number) => Math.min(limit, Math.max(-limit, value));
const colour = (c: RGB) => new Color().setRGB(c[0], c[1], c[2], SRGBColorSpace);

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
  private people: InstancedMesh[] = [];
  private withPeople = false;
  private turn = 0;
  private tilt = 0;
  private drag: { id: number; x: number; y: number } | null = null;
  private resize: ResizeObserver;

  constructor(private canvas: HTMLCanvasElement, private onLost: () => void) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: "low-power" });
    this.sharpness = new DrawSharpness(Math.min(window.devicePixelRatio || 1, 2));
    this.camera.rotation.order = "YXZ";
    canvas.addEventListener("pointerdown", this.onDown);
    canvas.addEventListener("pointermove", this.onMove);
    canvas.addEventListener("pointerup", this.onUp);
    canvas.addEventListener("pointercancel", this.onUp);
    canvas.addEventListener("webglcontextlost", this.onContextLost);
    canvas.addEventListener("webglcontextrestored", this.onContextRestored);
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

  lookAtStage() {
    this.turn = 0;
    this.tilt = 0;
    this.draw();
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
    this.canvas.removeEventListener("pointerdown", this.onDown);
    this.canvas.removeEventListener("pointermove", this.onMove);
    this.canvas.removeEventListener("pointerup", this.onUp);
    this.canvas.removeEventListener("pointercancel", this.onUp);
    this.canvas.removeEventListener("webglcontextlost", this.onContextLost);
    this.canvas.removeEventListener("webglcontextrestored", this.onContextRestored);
    this.clear();
    this.renderer.dispose();
  }

  private onDown = (event: PointerEvent) => {
    if (this.drag) return;
    this.drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    this.canvas.setPointerCapture(event.pointerId);
  };

  private onMove = (event: PointerEvent) => {
    if (this.drag?.id !== event.pointerId) return;
    // The hall follows the finger, as on a street photo.
    this.look((this.drag.x - event.clientX) * RADIANS_PER_PIXEL, (event.clientY - this.drag.y) * RADIANS_PER_PIXEL);
    this.drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
  };

  private onUp = (event: PointerEvent) => {
    if (this.drag?.id === event.pointerId) this.drag = null;
  };

  private onContextLost = (event: Event) => {
    event.preventDefault();
    this.lostTimer = window.setTimeout(this.onLost, RESTORE_WAIT_MS);
  };

  private onContextRestored = () => {
    window.clearTimeout(this.lostTimer);
    this.draw();
  };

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
    // About what a person takes in without turning: 60 degrees up and down, and not less than 60 across on a tall phone.
    camera.fov = camera.aspect >= 1 ? 60 : Math.min(85, (2 * Math.atan(Math.tan(Math.PI / 6) / camera.aspect) * 180) / Math.PI);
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

  private box(width: number, height: number, depth: number, x: number, y: number, z: number, tint: RGB) {
    const mesh = new Mesh(new BoxGeometry(width, height, depth), new MeshStandardMaterial({ color: colour(tint), roughness: 0.9 }));
    mesh.position.set(x, y, z);
    this.scene.add(mesh);
    return mesh;
  }

  /** One mesh with the same part for each seat. */
  private perSeat(seats: HallSeat[], geometry: BufferGeometry, tint: RGB, part: (seat: HallSeat) => Part): InstancedMesh {
    const mesh = new InstancedMesh(geometry, new MeshStandardMaterial({ color: colour(tint), roughness: 0.9 }), seats.length);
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
    this.scene.add(new HemisphereLight(colour(c.light), colour(c.floor), 2.4));
    const sun = new DirectionalLight(0xffffff, 1.4);
    // From above the audience towards the stage, so the stage is lit from the front.
    const front = stage.front ?? { x: 0, z: -1 };
    sun.position.set(stage.x - front.x * 20 + 6, 24, stage.z - front.z * 20);
    sun.target.position.set(stage.x, 0, stage.z);
    this.scene.add(sun, sun.target);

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
    const room = new Mesh(new BoxGeometry(roomX, ceiling, roomZ), new MeshStandardMaterial({ color: colour(c.wall), side: BackSide, roughness: 1 }));
    room.position.set((minX + maxX) / 2, ceiling / 2, (minZ + maxZ) / 2);
    const floor = new Mesh(new PlaneGeometry(roomX, roomZ), new MeshStandardMaterial({ color: colour(c.floor), roughness: 1 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(room.position.x, 0.01, room.position.z);
    this.scene.add(room, floor);

    const height = Math.max(stage.elevation, 0.05);
    this.box(stage.width, height, stage.depth, stage.x, height / 2, stage.z, c.stage);
    if (stage.isScreen) this.addScreen(hall, screen, c);
    else this.addPerformers(hall, front, c);
    if (stage.front && !stage.isScreen) {
      const across = front.x !== 0;
      const back = (across ? stage.width : stage.depth) / 2 + 0.1;
      const wide = (across ? stage.depth : stage.width) * 1.04;
      const tall = Math.min(4.5, ceiling - stage.elevation - 0.3);
      this.box(across ? 0.15 : wide, tall, across ? wide : 0.15, stage.x + front.x * back, stage.elevation + tall / 2, stage.z + front.z * back, c.backdrop);
    }

    for (const thing of hall.things) {
      const tall = Math.min(thing.height, ceiling - thing.bottom);
      if (tall > 0) this.box(thing.width, tall, thing.depth, thing.x, thing.bottom + tall / 2, thing.z, c.thing).rotation.y = thing.yaw;
    }

    this.addSeats(hall, c);
  }

  private addScreen(hall: SeatHall, size: ReturnType<typeof screenSize>, c: SeatViewColours) {
    const { stage } = hall;
    const across = stage.front !== null && stage.front.x !== 0;
    const frame = this.box(across ? 0.1 : size.width + 0.3, size.height + 0.3, across ? size.width + 0.3 : 0.1, stage.x, size.bottom + size.height / 2, stage.z, c.backdrop);
    // A screen shines by itself, so no light falls on it.
    const picture = new Mesh(new BoxGeometry(across ? 0.14 : size.width, size.height, across ? size.width : 0.14), new MeshBasicMaterial({ color: colour(c.screen) }));
    picture.position.copy(frame.position);
    this.scene.add(picture);
  }

  /** Three grown-ups on the stage show how large a performer looks from here. */
  private addPerformers(hall: SeatHall, front: { x: number; z: number }, c: SeatViewColours) {
    const { stage } = hall;
    const wide = front.x !== 0 ? stage.depth : stage.width;
    const part = (shape: CapsuleGeometry | SphereGeometry, rgb: RGB, x: number, y: number, z: number) => {
      const mesh = new Mesh(shape, new MeshStandardMaterial({ color: colour(rgb), roughness: 0.8 }));
      mesh.position.set(x, stage.elevation + y, z);
      this.scene.add(mesh);
      return mesh;
    };
    for (const at of wide > 4 ? [-0.25, 0, 0.25] : [0]) {
      const x = stage.x + front.z * wide * at;
      const z = stage.z + front.x * wide * at;
      for (const side of [-0.11, 0.11]) part(new CapsuleGeometry(0.085, 0.65, 4, 10), c.person, x + front.z * side, 0.41, z + front.x * side);
      // Shoulders are wider than a chest is deep.
      const torso = part(new CapsuleGeometry(0.16, 0.36, 4, 14), c.performer, x, 1.14, z);
      if (front.x !== 0) torso.scale.z = 1.5;
      else torso.scale.x = 1.5;
      part(new SphereGeometry(0.13, 16, 12), c.skin, x, 1.6, z);
    }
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
    });
    const depth = Math.min(0.45, rowGap * 0.6);
    this.perSeat(seats, cube(), c.seat, () => ({ x: 0, y: 0.4, z: 0, width, height: 0.1, depth }));
    this.perSeat(seats, cube(), c.seat, () => ({ x: 0, y: 0.62, z: depth / 2, width, height: 0.55, depth: 0.08 }));
    this.perSeat(seats, cube(), c.step, () => ({ x: 0, y: 0.18, z: 0, width: width * 0.25, height: 0.36, depth: depth * 0.5 }));

    this.people = [
      this.perSeat(seats, new SphereGeometry(1, 10, 8), c.skin, () => ({ x: 0, y: 1.15, z: 0.05, width: 0.1, height: 0.13, depth: 0.11 })),
      this.perSeat(seats, new SphereGeometry(1, 10, 8), c.person, () => ({ x: 0, y: 0.75, z: 0.05, width: Math.min(0.23, seatGap * 0.45), height: 0.32, depth: 0.14 })),
    ];
    for (const mesh of this.people) mesh.visible = this.withPeople;
  }
}
