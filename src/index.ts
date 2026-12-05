// Browser-safe entry point: everything exported here avoids node:* APIs.
export * from "./builder";
export * from "./raster/image";
export * from "./raster/png";
export * from "./raster/font";
export * from "./raster/markers";
export * from "./cell";
export * from "./oracle";
export * from "./features";
export { generateMatrix, matrixPicker, matrixSheets, matrixValid, type MatrixPickerInfo } from "./features/matrix/generate";
export type { MatrixSelection } from "./features/matrix";
export * from "./permute";
export * from "./emit";
export * from "./core";
export * from "./api";
export * from "./coverage";
