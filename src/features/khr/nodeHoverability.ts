/**
 * KHR_node_hoverability (ext.nodeHoverability). Spec: gltf/extensions/2.0/Khronos/KHR_node_hoverability/README.md
 *   l.158     intended for KHR_animation_pointer / KHR_interactivity, may be used independently
 *   l.162-176 "hover" action (start/stop) and the hover ray: a host interaction concept, NOT defined by the extension
 *   l.184     a hover applies to the first hoverable object along the ray; unhoverable ones are skipped "regardless of the opacity, visibility,
 *             or appearance" -> the flag has no rendering consequence
 *   l.188-194 `hoverable` boolean, default true; false covers the node and (recursively) all children, even children saying true
 *   l.223     pointer /nodes/{}/extensions/KHR_node_hoverability/hoverable (not exercised here)
 *   l.229-279 event/onHoverIn / event/onHoverOut (KHR_interactivity): covered by the interactivity suites
 *   l.283     with KHR_node_selectability the same object testing conditions apply
 * Same honest scope as KHR_node_selectability (see nodeSelectability.ts and nodeFlag.ts).
 */
import { flagModule } from "./nodeFlag";

export const nodeHoverability = flagModule({
  id: "ext.nodeHoverability",
  group: "KHR_node_hoverability",
  ext: "KHR_node_hoverability",
  prop: "hoverable",
  other: { ext: "KHR_node_selectability", prop: "selectable" },
  noun: "hovering",
  specLines: "README l.178-194"
});
