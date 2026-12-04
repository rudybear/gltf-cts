/** The writer registry: every way of putting a probe's value into its property (see types.ts). P3: static and the KHR_animation_pointer writers. */
import { animCubic, animLinear, animSlerp, animStep } from "./anim";
import { staticWriter } from "./static";
import type { Writer } from "./types";

export type { CellRecord, Json, Writer, WriterMutant } from "./types";
export { CAPTURE_TIME, keysOf, siblingPointer } from "./anim";
export { POINTER_EXT, setByPointer } from "./util";

export const WRITERS: Writer[] = [staticWriter, animStep, animLinear, animCubic, animSlerp];
export const writerById = (id: string): Writer | undefined => WRITERS.find((w) => w.id === id);
