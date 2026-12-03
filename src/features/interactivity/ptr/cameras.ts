/**
 * Camera Object Model pointers (ObjectModel.adoc l.176-183): every mutable perspective / orthographic property is read (the authored value),
 * written and read back on a camera that no node uses. The write is not rendered here (the harness frames every asset through its own front
 * camera, so a change of a glTF camera has no visible effect); the visible effect of camera properties is covered by the camera.* modules.
 */
import type { CellDef } from "../asset";
import { PTR_NODES, PTR_SET, P, roundTrip } from "./kit";

const PROPS: { kind: "perspective" | "orthographic"; name: string; rest: number; val: number }[] = [
  { kind: "perspective", name: "yfov", rest: 0.5, val: 0.75 }, { kind: "perspective", name: "aspectRatio", rest: 1.5, val: 2 },
  { kind: "perspective", name: "znear", rest: 0.125, val: 0.25 }, { kind: "perspective", name: "zfar", rest: 64, val: 128 },
  { kind: "orthographic", name: "xmag", rest: 1, val: 2 }, { kind: "orthographic", name: "ymag", rest: 1.5, val: 2.5 },
  { kind: "orthographic", name: "znear", rest: 0.125, val: 0.25 }, { kind: "orthographic", name: "zfar", rest: 64, val: 128 }
];

export function cameraCells(): CellDef[] {
  return PROPS.map((p) => ({
    id: `/cameras/{}/${p.kind}/${p.name}`, label: [`${p.kind.slice(0, 5)} ${p.name}`, `${p.rest} -> ${p.val}, back`],
    spec: `Specification.adoc l.4022, l.4096; ObjectModel.adoc (cameras/{}/${p.kind}/${p.name}, float, mutable); read the authored ${p.rest}, write ${p.val}, read back, restore`,
    covers: [...PTR_NODES, ...PTR_SET, P(`/cameras/{}/${p.kind}/${p.name}`)],
    stage(st) {
      const props = p.kind === "perspective" ? { yfov: 0.5, aspectRatio: 1.5, znear: 0.125, zfar: 64 } : { xmag: 1, ymag: 1.5, znear: 0.125, zfar: 64 };
      const cam = st.doc.push("cameras", { type: p.kind, [p.kind]: props }) as number;
      return { cam };
    },
    emit(c, S) {
      const rt = roundTrip(c, { pointer: `/cameras/${S.cam}/${p.kind}/${p.name}`, sig: "float", rest: p.rest, val: p.val });
      c.finish(rt.pass, rt.rows);
    }
  }));
}
