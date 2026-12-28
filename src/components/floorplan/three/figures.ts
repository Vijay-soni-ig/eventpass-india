import { BoxGeometry, BufferGeometry, CapsuleGeometry, Float32BufferAttribute, LatheGeometry, Matrix4, Quaternion, SphereGeometry, Vector2, Vector3 } from "three";

/**
 * The people drawn in a hall and on a stage: plain figures without a face, in a few poses, each one shape so that a
 * crowd is drawn in a handful of steps. Metres, for someone 1.75 m tall who looks along +z with their left at +x.
 */

export type Pose = "stand" | "walk" | "phone" | "talk" | "bag" | "sit";
export const POSES: Pose[] = ["stand", "walk", "phone", "talk", "bag", "sit"];

/** Which of a person's colours a part takes. Shoes, a phone and a bag take the colour of the hair. */
const enum Part { Clothes, Legs, Skin, Hair }

type Point = [number, number, number];

const UP = new Vector3(0, 1, 0);
const SEAT = 0.46;

/** Elbows and hands, feet and knees of each pose: the left side, then the right. */
interface Stance { hip: number; knees: [Point, Point]; feet: [Point, Point]; elbows: [Point, Point]; hands: [Point, Point] }
const HANGING: { elbows: [Point, Point]; hands: [Point, Point] } = { elbows: [[0.265, 1.12, -0.03], [-0.265, 1.12, -0.03]], hands: [[0.255, 0.87, 0.05], [-0.255, 0.87, 0.05]] };
const STANDING: Pick<Stance, "hip" | "knees" | "feet"> = { hip: 0.9, knees: [[0.1, 0.49, 0.02], [-0.12, 0.49, 0.05]], feet: [[0.1, 0.05, 0], [-0.15, 0.05, 0.07]] };
const STANCES: Record<Pose, Stance> = {
  stand: { ...STANDING, ...HANGING },
  walk: {
    hip: 0.88,
    knees: [[0.09, 0.5, 0.2], [-0.09, 0.49, -0.07]],
    feet: [[0.08, 0.06, 0.3], [-0.08, 0.11, -0.37]],
    elbows: [[0.25, 1.13, -0.14], [-0.25, 1.13, 0.03]],
    hands: [[0.24, 0.92, -0.17], [-0.21, 0.95, 0.22]],
  },
  phone: { ...STANDING, elbows: [HANGING.elbows[0], [-0.25, 1.13, 0.03]], hands: [HANGING.hands[0], [-0.1, 1.23, 0.25]] },
  talk: { ...STANDING, elbows: [[0.27, 1.14, -0.02], [-0.27, 1.14, 0.03]], hands: [[0.16, 1.05, 0.22], [-0.27, 1.22, 0.29]] },
  bag: { ...STANDING, elbows: [[0.27, 1.13, 0], [-0.27, 1.13, 0]], hands: [[0.05, 0.98, 0.18], [-0.05, 0.96, 0.18]] },
  sit: {
    hip: SEAT + 0.1,
    knees: [[0.11, SEAT + 0.07, 0.42], [-0.11, SEAT + 0.07, 0.42]],
    feet: [[0.12, 0.05, 0.4], [-0.12, 0.05, 0.47]],
    elbows: [[0.24, 0.79, 0.06], [-0.24, 0.79, 0.06]],
    hands: [[0.12, SEAT + 0.17, 0.3], [-0.12, SEAT + 0.17, 0.3]],
  },
};

class Body {
  /** `fine` for someone a walker stands next to; from above a much simpler shape looks the same. */
  constructor(private readonly fine: boolean) {}

  private readonly at: number[] = [];
  private readonly normals: number[] = [];
  private readonly parts: number[] = [];
  private readonly index: number[] = [];

  add(shape: BufferGeometry, part: Part, matrix: Matrix4 = new Matrix4()): this {
    shape.applyMatrix4(matrix);
    const base = this.parts.length;
    const { position, normal } = shape.attributes;
    for (let i = 0; i < position.count; i += 1) {
      this.at.push(position.getX(i), position.getY(i), position.getZ(i));
      this.normals.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      this.parts.push(part);
    }
    const index = shape.getIndex();
    for (let i = 0; i < (index?.count ?? 0); i += 1) this.index.push(base + index!.getX(i));
    shape.dispose();
    return this;
  }

  /** A round limb from one joint to the next, thinner at its end. */
  limb(part: Part, from: Point, to: Point, thick: number, thin = thick * 0.75): this {
    const [a, b] = [new Vector3(...from), new Vector3(...to)];
    const along = b.clone().sub(a);
    const long = along.length();
    const shape = new CapsuleGeometry(thick, long, 1, this.fine ? 7 : 4);
    const at = shape.attributes.position;
    for (let i = 0; i < at.count; i += 1) {
      // The capsule stands with its top at the first joint.
      const share = 1 + (thin / thick - 1) * Math.min(1, Math.max(0, 0.5 - at.getY(i) / long));
      at.setX(i, at.getX(i) * share);
      at.setZ(i, at.getZ(i) * share);
    }
    const turn = new Quaternion().setFromUnitVectors(UP, along.normalize().negate());
    return this.add(shape, part, new Matrix4().compose(a.add(b).multiplyScalar(0.5), turn, new Vector3(1, 1, 1)));
  }

  ball(part: Part, [x, y, z]: Point, [wide, high, deep]: Point, around = 6): this {
    const sides = this.fine ? around : Math.ceil(around / 2);
    return this.add(new SphereGeometry(1, sides, Math.max(3, Math.ceil(sides * 0.7))), part, new Matrix4().makeScale(wide, high, deep).setPosition(x, y, z));
  }

  /** A body turned on a lathe from [radius, height] pairs, bottom first, and pressed flatter from front to back. */
  turned(part: Part, outline: Array<[number, number]>, flat: number, y = 0): this {
    return this.add(new LatheGeometry(outline.map(([r, h]) => new Vector2(r, h)), this.fine ? 10 : 6), part, new Matrix4().makeScale(1, 1, flat).setPosition(0, y, 0));
  }

  build(): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(this.at, 3));
    geometry.setAttribute("normal", new Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute("part", new Float32BufferAttribute(this.parts, 1));
    geometry.setIndex(this.index);
    return geometry;
  }
}

/** From the waist to the neck, for a hip at height 0. */
const TORSO: Array<[number, number]> = [[0.135, -0.06], [0.152, 0.02], [0.142, 0.17], [0.172, 0.35], [0.188, 0.44], [0.15, 0.505], [0.065, 0.55]];
/** A long kurta or dress, from its hem to the waist. */
const SKIRT: Array<[number, number]> = [[0.225, -0.44], [0.205, -0.22], [0.18, -0.06], [0.15, 0.04]];

/** One figure. `long` gives long hair, and a long kurta to whoever is on their feet. */
export function figure(pose: Pose, long: boolean, fine: boolean): BufferGeometry {
  const { hip, knees, feet, elbows, hands } = STANCES[pose];
  const up = hip - 0.9;
  const body = new Body(fine);
  const seated = pose === "sit";
  for (const side of [0, 1]) {
    const out = side === 0 ? 1 : -1;
    body.limb(Part.Legs, [out * 0.09, hip - (seated ? 0.03 : long ? 0.22 : 0.05), 0], knees[side], 0.085, 0.06).limb(Part.Legs, knees[side], feet[side], 0.06, 0.043);
    body.ball(Part.Hair, [feet[side][0], feet[side][1] - 0.012, feet[side][2] + 0.05], [0.045, 0.038, 0.12]);
    body.limb(Part.Clothes, [out * 0.185, 1.375 + up, 0], elbows[side], 0.052, 0.042).limb(long ? Part.Clothes : Part.Skin, elbows[side], hands[side], 0.038, 0.028);
    body.ball(Part.Skin, hands[side], [0.034, 0.05, 0.04]);
  }
  if (!long || seated) body.ball(Part.Legs, [0, hip - 0.01, 0], [0.15, 0.11, 0.115]);
  body.turned(Part.Clothes, TORSO, 0.66, hip);
  if (long && !seated) body.turned(Part.Clothes, SKIRT, 0.88, hip);
  const head = 1.605 + up;
  // Whoever reads on a phone looks down at it.
  const ahead = pose === "phone" ? 0.045 : 0.012;
  body.limb(Part.Skin, [0, head - 0.06, ahead / 2], [0, head - 0.2, 0], 0.046, 0.052);
  body.ball(Part.Skin, [0, head, ahead], [0.087, 0.122, 0.1], 10).ball(Part.Skin, [0, head - 0.015, ahead + 0.098], [0.013, 0.022, 0.018], 6);
  body.ball(Part.Hair, [0, head + 0.032, ahead - 0.018], [0.096, 0.113, 0.104], 10);
  if (long) body.ball(Part.Hair, [0, head - 0.1, ahead - 0.075], [0.085, 0.17, 0.045], 10);
  if (pose === "phone") body.ball(Part.Hair, [-0.1, 1.275, 0.27], [0.036, 0.065, 0.012], 6);
  if (pose === "bag") body.add(new BoxGeometry(0.09, 0.3, 0.3), Part.Hair, new Matrix4().setPosition(0.31, 0.93, -0.02)).limb(Part.Hair, [0.3, 1.08, -0.02], [0.14, 1.44, -0.01], 0.012, 0.012);
  return body.build();
}
