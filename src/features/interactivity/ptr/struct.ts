/**
 * Object Model structure pointers (ObjectModel.adoc l.225-257, l.312-314): array lengths and object references of scenes, meshes, primitives,
 * materials, cameras, nodes, skins, animations and KHR_lights_punctual lights. All read-only: pointer/get must return the authored structure
 * (a reference equals the reference obtained through its own `/<array>/[i]` pointer, ref/eq), an out-of-range index is invalid
 * (Specification.adoc l.4054-4056), and pointer/set must answer `err` (l.4129-4131).
 *
 * The Sample Renderer harness injects one camera node into the scene, so `nodes.length`, `cameras.length` and the scene's root count are
 * checked as `>= authored` plus the index boundary (the last index is valid, the index `length` is not); the other arrays are exact.
 */
import { CT } from "../../../builder/doc";
import { f32, u8 } from "../../../builder/bytes";
import { addTrack, getAnimation } from "../../anim/common";
import type { CellDef, StageApi } from "../asset";
import type { Sig, Src } from "../graph";
import { PTR_NODES, PTR_SET, P, close, mustErr, pget, roFlow } from "./kit";

const OM = "ObjectModel.adoc";

/** An int literal whose value is the final length of a glTF array, patched after every cell added its objects. */
const lateInt = (c: Parameters<NonNullable<CellDef["emit"]>>[0], fn: (j: any) => number): Src => { // eslint-disable-line @typescript-eslint/no-explicit-any
  const lit = c.g.i(0);
  c.late((doc) => { (lit as { value: number[] }).value[0] = fn(doc.json); });
  return lit;
};

/** Fixtures that make sure an Object Model array exists in an asset (used by the isValid cells too). */
export const ARRAY_FIXTURES: Record<string, (st: StageApi) => unknown> = {};

export function structCells(): CellDef[] {
  const cells: CellDef[] = [];
  const base = (id: string, label: string[], spec: string, templates: string[], stage: ((st: StageApi) => unknown) | undefined, emit: CellDef["emit"]): void => {
    cells.push({ id, label, spec, covers: [...PTR_NODES, ...PTR_SET, ...templates.map(P)], stage, emit });
  };
  /** length pointer: valid, `>=` / `==` the authored count, boundary index validity, set -> err. */
  const lengthCheck = (c: Parameters<NonNullable<CellDef["emit"]>>[0], arr: string, count: (j: any) => number, exact: boolean): Src[] => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const g = c.g;
    const len = pget(g, `/${arr}.length`, "int");
    const want = lateInt(c, count);
    const pre = [len.ok, exact ? g.eq(len.v, want) : g.val("math/ge", { a: len.v, b: want })];
    return roFlow(c, { pointer: `/${arr}.length`, sig: "int", value: g.i(1), pre, want: len.v });
  };
  const sameRef = (c: Parameters<NonNullable<CellDef["emit"]>>[0], a: string, b: string, pa: Record<string, Src> = {}, pb: Record<string, Src> = {}): Src[] => {
    const g = c.g;
    const x = pget(g, a, "ref", pa), y = pget(g, b, "ref", pb);
    return [x.ok, y.ok, close(g, "ref", x.v, y.v)];
  };
  const finish = (c: Parameters<NonNullable<CellDef["emit"]>>[0], rows: Src[]) => c.finish(c.g.and(rows), rows);
  const hiddenMesh = (st: StageApi, name: string): number => st.scene.quadMesh(name, 0.01, 0.01, st.scene.material({ name: `in.${st.index}` }));

  // (fixtures are registered below)
  // scenes
  base("/scene", ["/scene, scenes/{n}", "ro refs; scenes.length"], `${OM} l.248 (scene, ref), l.249-250 (scenes.length, scenes/{}); the default scene is scenes/[0] in every asset of this suite`, ["/scene", "/scenes.length", "/scenes/{}"], undefined, (c) => {
    const g = c.g;
    const a = pget(g, "/scene", "ref"), b = pget(g, "/scenes/[i]", "ref", { i: g.i(0) });
    const n = pget(g, "/scenes.length", "int");
    const rows = roFlow(c, { pointer: "/scene", sig: "ref", value: g.nullRef(), pre: [a.ok, b.ok, close(g, "ref", a.v, b.v), n.ok, g.eq(n.v, g.i(1))] });
    const rows2 = mustErr(c, { pointer: "/scenes.length", sig: "int", value: g.i(2) });
    finish(c, [...rows, ...rows2]);
  });
  base("/scenes/{}/nodes", ["scenes/{s}/nodes", ".length and nodes/[i]"], `${OM} l.251-252 (scenes/{}/nodes.length, scenes/{}/nodes/[]); the scene has at least its cell root; the last index is valid, the index length is not`, ["/scenes/{}/nodes.length", "/scenes/{}/nodes/[]"], undefined, (c) => {
    const g = c.g;
    const len = pget(g, "/scenes/0/nodes.length", "int");
    const first = pget(g, "/scenes/0/nodes/[i]", "ref", { i: g.i(0) });
    const last = pget(g, "/scenes/0/nodes/[i]", "ref", { i: g.val("math/sub", { a: len.v, b: g.i(1) }) });
    const rows = roFlow(c, { pointer: "/scenes/0/nodes.length", sig: "int", value: g.i(9), pre: [len.ok, g.val("math/ge", { a: len.v, b: g.i(1) }), first.ok, last.ok], want: len.v });
    const rows2 = mustErr(c, { pointer: "/scenes/0/nodes/[i]", sig: "ref", value: g.nullRef(), params: { i: g.i(0) } });
    finish(c, [...rows, ...rows2]);
  });

  // meshes and primitives
  const meshFixture = (st: StageApi) => {
    const mA = st.scene.material({ name: `in.A.${st.index}` });
    const mB = st.scene.material({ name: `in.B.${st.index}`, baseColorFactor: [0.25, 0.5, 0.75, 1] });
    const a = st.scene.quadMesh(`in.prim.${st.index}`, 0.01, 0.01, mA);
    const mesh = st.doc.json.meshes[a];
    mesh.primitives.push({ ...mesh.primitives[0], material: mB });
    st.addNode({ name: `in.mesh.${st.index}`, mesh: a, translation: [st.center[0], st.center[1], -0.2] });
    return { mesh: a, mA, mB };
  };
  base("/meshes", ["meshes, primitives", "length, refs, material"], `${OM} l.232-236 (meshes.length, meshes/{}, primitives.length, primitives/{}, primitives/{}/material, all read-only refs / ints)`,
    ["/meshes.length", "/meshes/{}", "/meshes/{}/primitives.length", "/meshes/{}/primitives/{}/material"], meshFixture, (c, S) => {
      const g = c.g;
      const rows = lengthCheck(c, "meshes", (j) => j.meshes.length, true);
      const pl = pget(g, `/meshes/${S.mesh}/primitives.length`, "int");
      const matB = pget(g, `/meshes/${S.mesh}/primitives/[p]/material`, "ref", { p: g.i(1) });
      const matA = pget(g, `/meshes/${S.mesh}/primitives/[p]/material`, "ref", { p: g.i(0) });
      const refB = pget(g, `/materials/${S.mB}`, "ref"), refA = pget(g, `/materials/${S.mA}`, "ref");
      const pre = [pl.ok, g.eq(pl.v, g.i(2)), matB.ok, matA.ok, refB.ok, close(g, "ref", matB.v, refB.v), close(g, "ref", matA.v, refA.v), g.not(close(g, "ref", matA.v, refB.v))];
      const r1 = roFlow(c, { pointer: `/meshes/${S.mesh}/primitives.length`, sig: "int", value: g.i(5), pre, want: 2 });
      const r2 = mustErr(c, { pointer: `/meshes/${S.mesh}/primitives/[p]/material`, sig: "ref", value: g.nullRef(), params: { p: g.i(1) } });
      const r4 = mustErr(c, { pointer: `/meshes/[m]`, sig: "ref", value: g.nullRef(), params: { m: g.i(0) } });
      finish(c, [...rows, ...r1, ...r2, ...r4]);
    });
  base("/meshes/{}/primitives/{}", ["primitives/{m}/{p}", "ro ref"], `${OM} l.235 (meshes/{}/primitives/{}, ref, read-only)`, ["/meshes/{}/primitives/{}"], meshFixture, (c, S) => {
    const g = c.g;
    const prim = pget(g, `/meshes/${S.mesh}/primitives/[p]`, "ref", { p: g.i(1) });
    const other = pget(g, `/meshes/${S.mesh}/primitives/[p]`, "ref", { p: g.i(0) });
    const rows = roFlow(c, { pointer: `/meshes/${S.mesh}/primitives/[p]`, sig: "ref", value: g.nullRef(), params: { p: g.i(0) }, pre: [prim.ok, other.ok, g.not(close(g, "ref", prim.v, other.v))] });
    finish(c, rows);
  });
  base("/materials", ["materials.length", "/materials/{m}"], `${OM} l.229-230 (materials.length, materials/{}; read-only)`, ["/materials.length", "/materials/{}"], undefined, (c) => {
    const g = c.g;
    const rows = lengthCheck(c, "materials", (j) => j.materials.length, true);
    const r2 = mustErr(c, { pointer: "/materials/[m]", sig: "ref", value: g.nullRef(), params: { m: g.i(0) } });
    finish(c, [...rows, ...r2]);
  });
  base("/nodes/{}/mesh", ["node mesh", "ro ref"], `${OM} l.244 (nodes/{}/mesh, ref, read-only)`, ["/nodes/{}/mesh"], meshFixture, (c, S) => {
    const g = c.g;
    const r = pget(g, `/nodes/${S.node}/mesh`, "ref"), want = pget(g, `/meshes/${S.mesh}`, "ref");
    const rows = roFlow(c, { pointer: `/nodes/${S.node}/mesh`, sig: "ref", value: g.nullRef(), pre: [r.ok, want.ok, close(g, "ref", r.v, want.v)] });
    finish(c, rows);
  });
  // stage wrapper for the node/mesh cell: remember the node index
  const meshNodeCell = cells[cells.length - 1];
  meshNodeCell.stage = (st) => {
    const r = meshFixture(st);
    return { ...r, node: st.doc.json.nodes.length - 1 };
  };

  // cameras
  const camFixture = (st: StageApi) => {
    const cam = st.doc.push("cameras", { type: "perspective", perspective: { yfov: 0.5, znear: 0.125, zfar: 64 } }) as number;
    const node = st.addNode({ name: `in.cam.${st.index}`, camera: cam }, false);
    return { cam, node };
  };
  base("/cameras", ["cameras.length", "cameras/{c}, node camera"], `${OM} l.227-228, l.239 (cameras.length, cameras/{}, nodes/{}/camera; read-only)`, ["/cameras.length", "/cameras/{}", "/nodes/{}/camera"], camFixture, (c, S) => {
    const g = c.g;
    const rows = lengthCheck(c, "cameras", (j) => j.cameras.length, false);
    const same = sameRef(c, `/nodes/${S.node}/camera`, `/cameras/${S.cam}`);
    const r2 = roFlow(c, { pointer: `/nodes/${S.node}/camera`, sig: "ref", value: g.nullRef(), pre: same });
    const r3 = mustErr(c, { pointer: "/cameras/[c]", sig: "ref", value: g.nullRef(), params: { c: g.i(S.cam) } });
    finish(c, [...rows, ...r2, ...r3]);
  });

  // skins
  const skinFixture = (st: StageApi) => {
    const j0 = st.addNode({ name: `in.joint0.${st.index}` }, false);
    const j1 = st.addNode({ name: `in.joint1.${st.index}`, translation: [0, 0.5, 0] }, false);
    const root = st.addNode({ name: `in.skeleton.${st.index}`, children: [j0, j1], translation: [st.center[0], st.center[1], -0.2] });
    const doc = st.doc;
    const bytes = f32([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -0.5, 0, 1]);
    const ibm = doc.addAccessor({ bufferView: doc.addView(bytes), componentType: CT.f32, count: 2, type: "MAT4" });
    const skin = doc.push("skins", { name: `in.skin.${st.index}`, joints: [j0, j1], skeleton: root, inverseBindMatrices: ibm }) as number;
    // a skinned mesh instance (all vertices weighted to joint 0)
    const mat = st.scene.material({ name: `in.skinmat.${st.index}` });
    const q = st.scene.quadMesh(`in.skinned.${st.index}`, 0.01, 0.01, mat);
    const prim = doc.json.meshes[q].primitives[0];
    prim.attributes = {
      ...prim.attributes,
      JOINTS_0: doc.addAccessor({ bufferView: doc.addView(u8(new Array(16).fill(0)), { target: 34962 }), componentType: CT.u8, count: 4, type: "VEC4" }),
      WEIGHTS_0: doc.addFloats(Array.from({ length: 4 }, () => [1, 0, 0, 0]).flat(), "VEC4")
    };
    const node = st.addNode({ name: `in.skinned.node.${st.index}`, mesh: q, skin }, false);
    st.cell.addRoot(node); // a skinned mesh node must be a scene root (validator NODE_SKINNED_MESH_NON_ROOT)
    return { skin, j0, j1, root, node };
  };
  base("/skins", ["skins, joints", "length, refs, skeleton"], `${OM} l.253-257, l.246 (skins.length, skins/{}, joints.length, joints/[], skeleton, nodes/{}/skin; read-only)`,
    ["/skins.length", "/skins/{}", "/skins/{}/joints.length", "/skins/{}/joints/[]", "/skins/{}/skeleton", "/nodes/{}/skin"], skinFixture, (c, S) => {
      const g = c.g;
      const rows = lengthCheck(c, "skins", (j) => j.skins.length, true);
      const jl = pget(g, `/skins/${S.skin}/joints.length`, "int");
      const j1 = sameRef(c, `/skins/${S.skin}/joints/[j]`, `/nodes/${S.j1}`, { j: g.i(1) });
      const j0 = sameRef(c, `/skins/${S.skin}/joints/[j]`, `/nodes/${S.j0}`, { j: g.i(0) });
      const sk = sameRef(c, `/skins/${S.skin}/skeleton`, `/nodes/${S.root}`);
      const ns = sameRef(c, `/nodes/${S.node}/skin`, `/skins/${S.skin}`);
      const pre = [jl.ok, g.eq(jl.v, g.i(2)), ...j1, ...j0, ...sk, ...ns];
      const r1 = roFlow(c, { pointer: `/skins/${S.skin}/joints.length`, sig: "int", value: g.i(7), pre, want: 2 });
      const r2 = mustErr(c, { pointer: `/skins/${S.skin}/skeleton`, sig: "ref", value: g.nullRef() });
      const r3 = mustErr(c, { pointer: `/skins/${S.skin}/joints/[j]`, sig: "ref", value: g.nullRef(), params: { j: g.i(0) } });
      const r4 = mustErr(c, { pointer: `/nodes/${S.node}/skin`, sig: "ref", value: g.nullRef() });
      finish(c, [...rows, ...r1, ...r2, ...r3, ...r4]);
    });

  // animations
  base("/animations", ["animations.length", "animations/{a}"], `${OM} l.225-226 (animations.length, animations/{}; read-only)`, ["/animations.length", "/animations/{}"], (st) => {
    const node = st.addNode({ name: `in.anim.target.${st.index}` }, false);
    const anim = getAnimation(st.doc, st.doc.json.animations?.length ?? 0);
    addTrack(st.doc, anim, node, { path: "translation", interp: "LINEAR", times: [0, 1], values: [[0, 0, 0], [0.25, 0, 0]] });
    return { anim: st.doc.json.animations.length - 1 };
  }, (c, S) => {
    const g = c.g;
    const rows = lengthCheck(c, "animations", (j) => j.animations.length, true);
    const r2 = mustErr(c, { pointer: "/animations/[a]", sig: "ref", value: g.nullRef(), params: { a: g.i(S.anim) } });
    finish(c, [...rows, ...r2]);
  });

  // KHR_lights_punctual references
  base("/extensions/KHR_lights_punctual/lights", ["lights.length", "lights/{l}, node light"], `${OM} l.312-314 (lights.length, lights/{}, nodes/{}/extensions/KHR_lights_punctual/light; read-only)`,
    ["/extensions/KHR_lights_punctual/lights.length", "/extensions/KHR_lights_punctual/lights/{}"], (st) => {
      st.uses("KHR_lights_punctual");
      const ext = ((st.doc.json.extensions ??= {}).KHR_lights_punctual ??= { lights: [] });
      ext.lights.push({ type: "point", intensity: 0, color: [1, 1, 1], name: `in.light.${st.index}` });
      const light = ext.lights.length - 1;
      // a light outside every scene: the pointer works for nodes that are not in the scene (Specification.adoc l.3868-3871) and no light affects the shading
      const node = st.addNode({ name: `in.lightnode.${st.index}`, extensions: { KHR_lights_punctual: { light } } }, false);
      return { light, node };
    }, (c, S) => {
      const g = c.g;
      const len = pget(g, "/extensions/KHR_lights_punctual/lights.length", "int");
      const want = lateInt(c, (j) => j.extensions.KHR_lights_punctual.lights.length);
      const same = sameRef(c, `/extensions/KHR_lights_punctual/lights/[l]`, `/extensions/KHR_lights_punctual/lights/${S.light}`, { l: g.i(S.light) });
      const rows = roFlow(c, { pointer: "/extensions/KHR_lights_punctual/lights.length", sig: "int", value: g.i(9), pre: [len.ok, g.eq(len.v, want), ...same], want: len.v });
      const r2 = mustErr(c, { pointer: `/extensions/KHR_lights_punctual/lights/[l]`, sig: "ref", value: g.nullRef(), params: { l: g.i(S.light) } });
      finish(c, [...rows, ...r2]);
    });
  base("/nodes/{}/extensions/KHR_lights_punctual/light", ["node light", "ro ref"], `${OM} l.314 (nodes/{}/extensions/KHR_lights_punctual/light, ref, read-only)`, ["/nodes/{}/extensions/KHR_lights_punctual/light"], (st) => {
    st.uses("KHR_lights_punctual");
    const ext = ((st.doc.json.extensions ??= {}).KHR_lights_punctual ??= { lights: [] });
    ext.lights.push({ type: "point", intensity: 0, color: [1, 1, 1], name: `in.light.${st.index}` });
    const light = ext.lights.length - 1;
    return { light, node: st.addNode({ name: `in.lightnode.${st.index}`, extensions: { KHR_lights_punctual: { light } } }, false) };
  }, (c, S) => {
    const g = c.g;
    const same = sameRef(c, `/nodes/${S.node}/extensions/KHR_lights_punctual/light`, `/extensions/KHR_lights_punctual/lights/${S.light}`);
    finish(c, roFlow(c, { pointer: `/nodes/${S.node}/extensions/KHR_lights_punctual/light`, sig: "ref", value: g.nullRef(), pre: same }));
  });
  ARRAY_FIXTURES.cameras = camFixture;
  ARRAY_FIXTURES.skins = skinFixture;
  ARRAY_FIXTURES.meshes = meshFixture;
  ARRAY_FIXTURES.materials = meshFixture;
  ARRAY_FIXTURES.animations = cells.find((c) => c.id === "/animations")!.stage!;
  void ({} as Sig);
  return cells;
}
