/**
 * KHR_node_selectability (ext.nodeSelectability). Spec: gltf/extensions/2.0/Khronos/KHR_node_selectability/README.md
 *   l.20      intended for KHR_animation_pointer / KHR_interactivity, may be used independently
 *   l.24-34   "select" action and the selection ray: a host interaction concept, NOT defined by the extension
 *   l.42      a selection applies to the first selectable object along the ray; earlier unselectable ones are skipped "regardless of the opacity,
 *             visibility, or appearance" -> the flag has no rendering consequence
 *   l.46-52   `selectable` boolean, default true; false on a node covers the node and (recursively) all children, even children saying true
 *   l.81      pointer /nodes/{}/extensions/KHR_node_selectability/selectable (animation/interactivity target, not exercised here)
 *   l.85-114  event/onSelect (KHR_interactivity): covered by the interactivity suites, not here
 *   l.118     with KHR_node_hoverability a viewer uses the same object testing conditions
 * Honest scope: no renderer implements picking from the extension in its render path (grep of three.js, Babylon.js and the Sample Renderer finds only
 * generic userData / unknown-extension handling), and a screenshot cannot show a selection. What IS testable by the self-verifying oracle is that
 * the extension is accepted and has no visual effect; the harness pointer proof of concept (see harness/page/types.ts `input`) adds a
 * harness-defined picking reference. See nodeFlag.ts for the design.
 */
import { flagModule } from "./nodeFlag";

export const nodeSelectability = flagModule({
  id: "ext.nodeSelectability",
  group: "KHR_node_selectability",
  ext: "KHR_node_selectability",
  prop: "selectable",
  other: { ext: "KHR_node_hoverability", prop: "hoverable" },
  noun: "selection",
  specLines: "README l.36-52"
});
