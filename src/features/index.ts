// Feature modules register themselves on import. Add a module: create it, import it here.
import "./textureSampler";
import "./materialAlpha";
export * from "./types";
export * from "./registry";
export { textureSampler, wrapAtlas, WRAPS } from "./textureSampler";
export { materialAlpha } from "./materialAlpha";
