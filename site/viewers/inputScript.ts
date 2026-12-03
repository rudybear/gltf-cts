import type { ManifestEntry } from "../../src/emit";
import { CELL_WIDTH, SHEET_WIDTH, fitCamera, imageSize } from "../../src/oracle/frontview";
import type { InputScript } from "./types";

/**
 * The test's scripted pointer input (what the CI harness clicks / hovers), converted from pixels of the harness's front
 * render to world XY, so every site viewer can replay it on its own stage. Camera tests (asset camera) have none.
 */
export function inputScript(t: ManifestEntry): InputScript | undefined {
  const ev = t.interactivity?.input;
  if (!ev?.length || t.assetCamera !== undefined) return undefined;
  const cam = fitCamera(t.bounds);
  const size = imageSize(cam, t.pixelWidth ?? (t.layout === "sheet" ? SHEET_WIDTH : CELL_WIDTH));
  return {
    events: ev.map((e) => ({
      t: e.t ?? 0,
      kind: e.kind,
      wx: cam.cx + ((e.x - size.width / 2) / (size.width / 2)) * cam.halfW,
      wy: cam.cy + ((size.height / 2 - e.y) / (size.height / 2)) * cam.halfH
    })),
    bounds: { cx: cam.cx, cy: cam.cy, sx: t.bounds.max[0] - t.bounds.min[0], sy: t.bounds.max[1] - t.bounds.min[1] }
  };
}
