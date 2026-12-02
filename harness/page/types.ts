/** Contract between the Node driver and the harness pages (`window.harnessRender`). */
export interface RenderRequest {
  /** glTF JSON text (self-contained, embedded buffers). */
  gltf: string;
  width: number;
  height: number;
  /** Orthographic front camera in world units (three.js); the sample renderer reads it from the injected camera node. */
  camera: { cx: number; cy: number; halfW: number; halfH: number };
}
export interface RenderResult {
  /** PNG data URL of the canvas. */
  png: string;
  /** Raw RGBA8 pixels, base64, top row first. */
  rgba: string;
  info: string;
}
declare global {
  interface Window {
    harnessRender?: (req: RenderRequest) => Promise<RenderResult>;
  }
}
