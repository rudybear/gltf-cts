/** Object Model pointer sweep modules (interactivity.ptr.*): every KHR_interactivity pointer template is read, written, and its visible effect judged. */
import { defineGridModule } from "../module";
import { nodeCells } from "./nodes";

export const interactivityPtrNodes = defineGridModule({
  id: "interactivity.ptr.nodes", group: "Interactivity_Ptr_Nodes",
  summary: "Object Model pointers of glTF nodes: translation, rotation, scale (written; the check plate appears), matrix and globalMatrix (read-only), parent / children, nodes.length, KHR_node_visibility, KHR_node_selectability, KHR_node_hoverability.",
  cells: nodeCells,
  extraExtensions: ["KHR_node_visibility", "KHR_node_selectability", "KHR_node_hoverability"]
});
