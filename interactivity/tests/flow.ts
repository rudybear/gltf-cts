import { createEngine, m } from "@gltfi/runtime-lib";

// Control-flow cells. Cell k's check plate is /nodes/<1000+k>/translation; its result variable is TestResult_HasPassed_<id>.
// Orders and counts are folded into an int log (log = log * 10 + digit) and compared with the spec-derived expectation.
export default createEngine((rt) => {
  const V = rt.vars({
    P0: rt.withId("TestResult_HasPassed_flow/branch", rt.bool(false)),
    P1: rt.withId("TestResult_HasPassed_flow/switch", rt.bool(false)),
    P2: rt.withId("TestResult_HasPassed_flow/while", rt.bool(false)),
    P3: rt.withId("TestResult_HasPassed_flow/doN", rt.bool(false)),
    log1: rt.int(0),
    log2: rt.int(0),
    log4: rt.int(0),
    cnt: rt.int(0),
    c: rt.int(0)
  });
  const doN1 = rt.doNState();
  rt.onStart(() => {
    // flow/branch: only the taken side runs
    if (V.log1 === 0) { V.log1 = 1; } else { V.log1 = 2; }
    if (V.log1 === 1) { rt.ptrSet("/nodes/1000/translation", "float3", [0, 0, 0.02]); V.P0 = true; }
  });
  rt.onStart(() => {
    // flow/switch on an int: case 2 runs, nothing else
    switch (V.log2) {
      case 1: V.log2 = 11; break;
      case 0: V.log2 = 5; break;
      default: V.log2 = 99; break;
    }
    if (V.log2 === 5) { rt.ptrSet("/nodes/1001/translation", "float3", [0, 0, 0.02]); V.P1 = true; }
  });
  rt.onStart(() => {
    while (V.cnt < 3) { V.cnt = (V.cnt + 1) | 0; V.log4 = (V.log4 + 2) | 0; }
    if (V.log4 === 6) { rt.ptrSet("/nodes/1002/translation", "float3", [0, 0, 0.02]); V.P2 = true; }
  });
  rt.onStart(() => {
    if (rt.doN(doN1, 2)) { V.c = (V.c + 1) | 0; }
    if (rt.doN(doN1, 2)) { V.c = (V.c + 1) | 0; }
    if (rt.doN(doN1, 2)) { V.c = (V.c + 1) | 0; }
    if (V.c === 2) { rt.ptrSet("/nodes/1003/translation", "float3", [0, 0, 0.02]); V.P3 = true; }
  });
});
