// Feature modules register themselves on import. Add a module: create it, import it here.
import "./textureSampler";
export * from "./types";
export * from "./registry";
export { textureSampler, wrapAtlas, WRAPS } from "./textureSampler";
import "./geom/bufferLayout";
import "./geom/componentType";
import "./geom/sparse";
import "./geom/primitiveMode";
import "./geom/nodeTransform";
import "./geom/scene";
import "./geom/morphStatic";
import "./geom/skinStatic";
