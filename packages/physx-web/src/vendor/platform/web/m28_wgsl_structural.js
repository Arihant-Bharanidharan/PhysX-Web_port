// M28 structural WGSL validator for bounded profiles.
// NOT a full WGSL parser and NOT a security sandbox. It performs token-aware
// structural checks sufficient to reject the documented unsupported constructs
// and to extract resource/entry-point declarations consistently. It complements
// (never replaces) the GPU compiler's own validation of native WGSL.

export const M28S_FORMAT = "physx-web-m28-structural-v1";
export const M28S_VERSION = 1;

function fail(kind, msg) { const e = new Error(`M28 structural: ${kind}: ${msg}`); e.name = "M28StructuralError"; e.m28Kind = kind; return e; }

/** Strip comments and string literals so keyword scans cannot be tricked by
 *  comments or text in constants. Returns a normalized source string. */
export function m28sNormalize(source) {
  if (typeof source !== "string") throw fail("source", "source must be a string");
  let out = "", i = 0, inLine = false, inBlock = 0;
  while (i < source.length) {
    const c = source[i], n = source[i + 1];
    if (inLine) { if (c === "\n") { inLine = false; out += "\n"; } i++; continue; }
    if (inBlock) {
      if (c === "/" && n === "*") { inBlock++; i += 2; continue; }
      if (c === "*" && n === "/") { inBlock--; i += 2; continue; }
      if (c === "\n") out += "\n";
      i++; continue;
    }
    if (c === "/" && n === "/") { inLine = true; i += 2; continue; }
    if (c === "/" && n === "*") { inBlock = 1; i += 2; continue; }
    if (c === '"') {
      out += " ";
      i++;
      while (i < source.length && source[i] !== '"') { if (source[i] === "\\") i++; i++; }
      if (source[i] === '"') i++;
      out += " ";
      continue;
    }
    out += c; i++;
  }
  if (inBlock) throw fail("source", "unterminated block comment");
  return out;
}

export function m28sBalance(source) {
  const pairs = { ")": "(", "]": "[", "}": "{" };
  const stack = [];
  const norm = m28sNormalize(source);
  for (let i = 0; i < norm.length; i++) {
    const c = norm[i];
    if (c === "(" || c === "[" || c === "{") stack.push({ c, i });
    else if (pairs[c]) {
      const top = stack.pop();
      if (!top || top.c !== pairs[c]) throw fail("syntax", `unbalanced ${c} at ${i}`);
    }
  }
  if (stack.length) throw fail("syntax", `unclosed ${stack[stack.length - 1].c} at ${stack[stack.length - 1].i}`);
  return { ok: true, chars: norm.length };
}

const FORBIDDEN = [
  [/\bwhile\s*\(/g, "while loops"],
  [/\bloop\s*\{/g, "loop constructs"],
  [/\batomic\s*</g, "atomic operations"],
  [/\bworkgroupBarrier\s*\(/g, "workgroup barriers"],
  [/\bworkgroupUniformLoad\s*\(/g, "workgroup loads"],
  [/\bvar\s*<\s*workgroup\b/g, "workgroup storage"],
  [/\btexture\w*\s*</g, "texture types"],
  [/\btextureSample\s*\(|\btextureLoad\s*\(/g, "texture sampling"],
  [/\bf16\b|\bf64\b/g, "f16/f64 types"],
  [/\bsubgroup\w*/g, "subgroup operations"],
  [/\bptr\s*</g, "pointer parameters"],
  [/\bdiscard\b/g, "discard"],
  [/^\s*enable\s+/gm, "enable directives"],
  [/^\s*requires\s+/gm, "requires directives"],
  [/\bbreak\s+if\b/g, "break-if"],
];

/** Iterate for-loops and require a static literal unsigned bound. Both typed
 *  (`var k: u32 = 0u`) and inferred (`var k = 0u`) unsigned counters are
 *  accepted; any other for-loop shape is rejected. */
export function m28sCheckBoundedLoops(source, maxBound = 4096) {
  const norm = m28sNormalize(source);
  const loops = [];
  const re = /\bfor\s*\(\s*var\s+\w+\s*(?::\s*u32\s*)?=\s*[^;]+;\s*[^;]+?<\s*(\d+)\s*u?\s*;/g;
  let m;
  while ((m = re.exec(norm)) !== null) {
    const bound = Number(m[1]);
    if (!Number.isInteger(bound) || bound < 1 || bound > maxBound) {
      throw fail("bounded", `loop bound ${bound} outside 1..${maxBound}`);
    }
    loops.push(bound);
  }
  const totals = (norm.match(/\bfor\s*\(/g) ?? []).length;
  if (totals !== loops.length) throw fail("bounded", `${totals - loops.length} for-loop(s) lack a static literal u32 bound`);
  return { ok: true, loops };
}

export function m28sExtract(source) {
  const norm = m28sNormalize(source);
  const entries = [...norm.matchAll(/@compute\s+@workgroup_size\s*\(\s*(\d+)\s*(?:,\s*(\d+)\s*)?(?:,\s*(\d+)\s*)?\)\s*fn\s+(\w+)\s*\(/g)]
    .map((m) => ({ entryPoint: m[4], workgroup: [Number(m[1]), Number(m[2] ?? 1), Number(m[3] ?? 1)] }));
  const bindings = [...norm.matchAll(/@group\s*\(\s*(\d+)\s*\)\s*@binding\s*\(\s*(\d+)\s*\)\s*var\s*<\s*(uniform|storage)\s*(?:,\s*(read|read_write))?\s*>\s*(\w+)/g)]
    .map((m) => ({ group: Number(m[1]), binding: Number(m[2]), address: m[3], access: m[4] ?? "read_write", name: m[5] }));
  return { entries, bindings };
}

/**
 * Run the structural subset checks. All checks run by default. Callers may
 * pass `options.checks` to request a strict additive subset — e.g.
 * `["forbidden"]` scans only the documented unsupported constructs and leaves
 * every other judgement (syntax, entry points, bindings, GPU validity) to the
 * authoritative GPU compiler and the existing engine validators.
 */
export function m28sValidate(source, options = {}) {
  const checks = options.checks === undefined ? null : new Set(options.checks);
  const want = (name) => checks === null || checks.has(name);
  let norm;
  try { norm = m28sNormalize(source); }
  catch (e) {
    // In subset mode a lexical complaint is not authoritative; defer to the compiler.
    if (checks === null) throw e;
    norm = typeof source === "string" ? source : "";
  }
  const balance = want("syntax") ? m28sBalance(source) : null;
  const forbidden = [];
  if (want("forbidden")) {
    for (const [re, label] of FORBIDDEN) {
      if (re.test(norm)) forbidden.push(label);
      re.lastIndex = 0;
    }
    if (forbidden.length) throw fail("forbidden", forbidden.join(", "));
  }
  const loops = want("bounded") ? m28sCheckBoundedLoops(source, options.maxBoundedLoop ?? 4096).loops : [];
  const decl = (want("entry") || want("workgroup") || want("binding"))
    ? m28sExtract(source) : { entries: [], bindings: [] };
  if (want("entry") && !decl.entries.length) throw fail("entry", "no @compute @workgroup_size entry point found");
  if (want("workgroup")) {
    for (const e of decl.entries) {
      const wg = e.workgroup[0] * e.workgroup[1] * e.workgroup[2];
      if (wg < 1 || wg > (options.maxInvocations ?? 256)) throw fail("workgroup", `${e.entryPoint} workgroup ${wg} exceeds limit`);
    }
  }
  if (want("binding")) {
    const groups = new Set(decl.bindings.map((b) => b.group));
    for (const g of groups) if (g !== 0) throw fail("binding", `group ${g} is not exposed`);
  }
  return { ok: true, format: M28S_FORMAT, version: M28S_VERSION, balance, loops,
    entries: decl.entries, bindings: decl.bindings, normalizedChars: norm.length,
    note: "Structural subset only; not a full WGSL parser or a security sandbox" };
}
