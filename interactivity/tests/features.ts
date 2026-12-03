import { createEngine, m } from "@gltfi/runtime-lib";

// Feature-connected cells: inputs are read from REAL glTF properties (pointer/get), the result is checked inside the graph and then
// written to a real property of the cell's check plate. Placeholders: /nodes/1000+k, /materials/1000+k = the check plate of cell k
// (its visible effect target); /nodes/2000+k, /materials/2000+k, /cameras/2000+k = input carriers (see src/features/interactivity/scenario.ts).
export default createEngine((rt) => {
  const V = rt.vars({
    P0: rt.withId("TestResult_HasPassed_node translation + scale (math/add float3)", rt.bool(false)),
    P1: rt.withId("TestResult_HasPassed_node translation * scale (math/mul float3)", rt.bool(false)),
    P2: rt.withId("TestResult_HasPassed_node rotation (math/rotate3D, math/dot)", rt.bool(false)),
    P3: rt.withId("TestResult_HasPassed_material baseColorFactor (math/add float4)", rt.bool(false)),
    P4: rt.withId("TestResult_HasPassed_KHR_node_visibility (math/not)", rt.bool(false)),
    P5: rt.withId("TestResult_HasPassed_KHR_texture_transform offset (math/sub float2)", rt.bool(false)),
    P6: rt.withId("TestResult_HasPassed_KHR_materials_emissive_strength (math/mul float)", rt.bool(false)),
    P7: rt.withId("TestResult_HasPassed_camera yfov (math/mul float)", rt.bool(false)),
    P8: rt.withId("TestResult_HasPassed_pointer/get of a node outside the scene", rt.bool(false))
  });
  rt.onStart(() => {
    const r = m.add(rt.ptrGet("/nodes/2000/translation", "float3").value, rt.ptrGet("/nodes/2000/scale", "float3").value);
    if (m.eq(r, [0, 0, 0.02])) {
      V.P0 = true;
      rt.ptrSet("/nodes/1000/translation", "float3", r);
    }
  });
  rt.onStart(() => {
    const r = m.mul(rt.ptrGet("/nodes/2001/translation", "float3").value, rt.ptrGet("/nodes/2001/scale", "float3").value);
    if (m.eq(r, [0, 0, 0.02])) {
      V.P1 = true;
      rt.ptrSet("/nodes/1001/translation", "float3", r);
    }
  });
  rt.onStart(() => {
    const v = m.rotate3D([1, 0, 0], rt.ptrGet("/nodes/2002/rotation", "float4").value);
    const d = m.dot(v, [0, 1, 0]);
    if (m.abs(d - 1) < 1e-9) {
      V.P2 = true;
      rt.ptrSet("/nodes/1002/translation", "float3", m.combine3(0, 0, d * 0.02));
    }
  });
  rt.onStart(() => {
    const w = m.add(rt.ptrGet("/materials/2003/pbrMetallicRoughness/baseColorFactor", "float4").value, [0.75, 0.5, 0.25, 0.5]);
    if (m.eq(w, [1, 1, 1, 1])) {
      V.P3 = true;
      rt.ptrSet("/materials/1003/pbrMetallicRoughness/baseColorFactor", "float4", w);
    }
  });
  rt.onStart(() => {
    const hidden = rt.ptrGet("/nodes/2004/extensions/KHR_node_visibility/visible", "bool").value;
    if (!hidden) {
      V.P4 = true;
      rt.ptrSet("/nodes/1004/extensions/KHR_node_visibility/visible", "bool", !hidden);
    }
  });
  rt.onStart(() => {
    const o = m.sub(rt.ptrGet("/materials/2005/emissiveFactor", "float3").value, [0.5, 0.25, 0.125]);
    if (m.eq(o, [0, 0, 0])) {
      V.P5 = true;
      rt.ptrSet("/materials/1005/pbrMetallicRoughness/baseColorTexture/extensions/KHR_texture_transform/offset", "float2", [0, 0]);
    }
  });
  rt.onStart(() => {
    const e = m.mul(rt.ptrGet("/materials/2006/extensions/KHR_materials_emissive_strength/emissiveStrength", "float").value, 0.008);
    if (m.abs(e - 0.02) < 1e-12) {
      V.P6 = true;
      rt.ptrSet("/nodes/1006/translation", "float3", m.combine3(0, 0, e));
    }
  });
  rt.onStart(() => {
    const y = rt.ptrGet("/cameras/2007/perspective/yfov", "float").value * 0.04;
    if (m.abs(y - 0.02) < 1e-12) {
      V.P7 = true;
      rt.ptrSet("/nodes/1007/translation", "float3", m.combine3(0, 0, y));
    }
  });
  rt.onStart(() => {
    const r = m.add(rt.ptrGet("/nodes/2008/translation", "float3").value, rt.ptrGet("/nodes/2008/scale", "float3").value);
    if (m.eq(r, [0, 0, 0.02])) {
      V.P8 = true;
      rt.ptrSet("/nodes/1008/translation", "float3", r);
    }
  });
});
