/** The writer registry: every way of putting a probe's value into its property (see types.ts). P3: static and the KHR_animation_pointer writers; P4: the KHR_interactivity writers (ia.*). */
import { iaAnimStart, iaInterpolate, iaSet, iaVariable } from "./ia";
import { animCubic, animLinear, animSlerp, animStep } from "./anim";
import { staticWriter } from "./static";
import type { Writer } from "./types";

export type { CellRecord, IaTiming, Json, Trigger, ValueClass, Writer, WriterAxes, WriterMutant } from "./types";
export { NO_AXES, TRIGGERS, VALUE_CLASSES } from "./types";
export { BOUNDARY, SELECT_SUBSET, BUTTON, targetOf } from "./ia";
export { fireAt } from "./iaSheet";
export { CAPTURE_TIME, keysOf, siblingPointer } from "./anim";
export { POINTER_EXT, setByPointer } from "./util";

export const WRITERS: Writer[] = [staticWriter, animStep, animLinear, animCubic, animSlerp, iaSet, iaInterpolate, iaAnimStart, iaVariable];
export const writerById = (id: string): Writer | undefined => WRITERS.find((w) => w.id === id);
