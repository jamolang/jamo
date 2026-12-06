// Jamo in the browser, part 3: turns a checked program into JavaScript, and the runtime it uses.
// Ints are JS numbers while they fit in 53 bits and BigInts past that, always wrapped to 64 bits, so math gives
// exactly what jamo.exe gives. Floats are JS numbers. Text is UTF-8 bytes in a JS string, one char per byte.
(function () {
  "use strict";
  const J = (globalThis.JamoLang = globalThis.JamoLang || {});

  // --- Runtime ---

  class JamoFail extends Error {
    constructor(words) {
      super(words);
      this.words = words;
    }
  }
  const fail = (words) => {
    throw new JamoFail(words);
  };

  const SAFE = 9007199254740991;
  const SAFE_BIG = 9007199254740991n;
  function wrap(b) {
    b = BigInt.asIntN(64, b);
    return b >= -SAFE_BIG && b <= SAFE_BIG ? Number(b) : b;
  }
  function add(a, b) {
    if (typeof a === "number" && typeof b === "number") {
      const r = a + b;
      if (r >= -SAFE && r <= SAFE) return r;
    }
    return wrap(BigInt(a) + BigInt(b));
  }
  function sub(a, b) {
    if (typeof a === "number" && typeof b === "number") {
      const r = a - b;
      if (r >= -SAFE && r <= SAFE) return r + 0;
    }
    return wrap(BigInt(a) - BigInt(b));
  }
  function mul(a, b) {
    if (typeof a === "number" && typeof b === "number") {
      const r = a * b;
      if (r >= -SAFE && r <= SAFE) return r + 0;
    }
    return wrap(BigInt(a) * BigInt(b));
  }
  function div(a, b) {
    if (b === 0) fail("division by zero");
    if (typeof a === "number" && typeof b === "number") return Math.trunc(a / b) + 0;
    return wrap(BigInt(a) / BigInt(b));
  }
  function mod(a, b) {
    if (b === 0) fail("division by zero");
    if (typeof a === "number" && typeof b === "number") return (a % b) + 0;
    return wrap(BigInt(a) % BigInt(b));
  }
  const plural = (n, one, many) => n + (n === 1 ? one : many);
  function ai(a, i) {
    if (i >= 0 && i < a.length) return a[i];
    fail("index " + i + " is outside this array, which has " + plural(a.length, " item", " items"));
  }
  function aiCheck(a, i) {
    if (i >= 0 && i < a.length) return i;
    fail("index " + i + " is outside this array, which has " + plural(a.length, " item", " items"));
  }
  function si(s, i) {
    if (i >= 0 && i < s.length) return s[i];
    fail("index " + i + " is outside this string, which has " + plural(s.length, " byte", " bytes"));
  }
  function byteAt(s, i) {
    if (i >= 0 && i < s.length) return s.charCodeAt(i);
    fail("index " + i + " is outside this string, which has " + plural(s.length, " byte", " bytes"));
  }
  function pop(a) {
    if (a.length === 0) fail("pop needs an item, but this array is empty");
    return a.pop();
  }
  function f2i(x) {
    if (!(x >= -9223372036854775808 && x < 9223372036854775808)) fail("this float doesn't fit in an int");
    const t = Math.trunc(x);
    return Number.isSafeInteger(t) ? t + 0 : wrap(BigInt(t));
  }
  const i2f = (n) => Number(n);
  function s2i(s) {
    if (/^-?[0-9]+$/.test(s)) {
      const b = BigInt(s);
      if (b >= -9223372036854775808n && b <= 9223372036854775807n) return wrap(b);
    }
    fail("can't turn \"" + s + "\" into an int");
  }
  function s2f(s) {
    if (/^-?[0-9]+(\.[0-9]+)?$/.test(s)) {
      const x = Number(s);
      if (Number.isFinite(x) && (x !== 0 || !/[1-9]/.test(s))) return x;
    }
    fail("can't turn \"" + s + "\" into a float");
  }

  // Floats show up to 6 decimals, rounded exactly (ties to even), or past 1e16 as 7 digits like 1.234568e+29
  const view = new DataView(new ArrayBuffer(8));
  function exactParts(a) {
    view.setFloat64(0, a);
    const hi = view.getUint32(0);
    const lo = view.getUint32(4);
    const e = (hi >>> 20) & 0x7ff;
    const m = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
    if (e === 0) return [m, -1074];
    return [m | (1n << 52n), e - 1075];
  }
  function roundHalfEven(num, den) {
    let q = num / den;
    const r2 = (num % den) * 2n;
    if (r2 > den || (r2 === den && q % 2n === 1n)) q += 1n;
    return q;
  }
  function fmtFloat(x) {
    if (x !== x) return "nan";
    if (x === Infinity) return "inf";
    if (x === -Infinity) return "-inf";
    const negative = x < 0 || Object.is(x, -0);
    const a = Math.abs(x);
    const [m, e] = exactParts(a);
    let out;
    if (a >= 1e16) {
      let digits = (m << BigInt(e)).toString();
      let exponent = digits.length - 1;
      if (digits.length > 7) {
        const rounded = roundHalfEven(BigInt(digits), 10n ** BigInt(digits.length - 7));
        digits = rounded.toString();
        if (digits.length > 7) {
          exponent++;
          digits = digits.slice(0, 7);
        }
      }
      let frac = digits.slice(1).replace(/0+$/, "");
      if (frac === "") frac = "0";
      out = digits[0] + "." + frac + "e+" + (exponent < 10 ? "0" : "") + exponent;
    } else {
      let scaled;
      if (e >= 0) scaled = (m << BigInt(e)) * 1000000n;
      else scaled = roundHalfEven(m * 1000000n, 1n << BigInt(-e));
      const digits = scaled.toString().padStart(7, "0");
      let frac = digits.slice(-6).replace(/0+$/, "");
      if (frac === "") frac = "0";
      out = digits.slice(0, -6) + "." + frac;
    }
    return negative ? "-" + out : out;
  }

  // How print and string() show any value
  function show(v, t, seen) {
    switch (t.kind) {
      case "int": return String(v);
      case "float": return fmtFloat(v);
      case "bool": return v ? "true" : "false";
      case "string": return v;
      case "func": return t.name;
    }
    if (t.isEnum) return t.name + "." + t.members[v];
    seen = seen || [];
    if (seen.includes(v)) return "...";
    seen.push(v);
    let out;
    const inner = (x, xt) => (xt.kind === "string" ? "\"" + x + "\"" : show(x, xt, seen));
    if (t.isArray) out = "[" + v.map((x) => inner(x, t.elem)).join(", ") + "]";
    else if (t.isData) {
      const carried = t.carried[v.$m];
      out = t.name + "." + t.members[v.$m] + (carried.length > 0 ? "(" + v.$v.map((x, i) => inner(x, carried[i].type)).join(", ") + ")" : "");
    } else out = t.name + "{" + t.fields.map((f) => f.name + ": " + inner(v["f_" + f.name], f.type)).join(", ") + "}";
    seen.pop();
    return out;
  }

  function hashOf(v, isText) {
    const M = (1n << 64n) - 1n;
    let x;
    if (isText) {
      x = 0xcbf29ce484222325n;
      for (let i = 0; i < v.length; i++) x = ((x ^ BigInt(v.charCodeAt(i))) * 0x100000001b3n) & M;
    } else x = BigInt.asUintN(64, BigInt(typeof v === "boolean" ? (v ? 1 : 0) : v));
    x ^= x >> 30n;
    x = (x * 0xbf58476d1ce4e5b9n) & M;
    x ^= x >> 27n;
    x = (x * 0x94d049bb133111ebn) & M;
    x ^= x >> 31n;
    return wrap(x >> 1n);
  }

  // --- Turning the program into JavaScript ---

  const BUILTIN_CODE = {
    input: () => "$io.input()",
    args: () => "$io.args()",
    read_file: (a) => "$io.readFile(" + a[0] + ")",
    write_file: (a) => "$io.writeFile(" + a[0] + ", " + a[1] + ")",
    exists: (a) => "$io.exists(" + a[0] + ")",
    fail: (a) => "$rt.fail(" + a[0] + ")",
    byte: (a) => "$byte(" + a[0] + ", " + a[1] + ")",
    wide: (a) => "$win.mem.wide(" + a[0] + ")",
    memory: (a) => "$win.mem.alloc(" + a[0] + ")",
    memory_text: (a) => "$win.mem.text(" + a[0] + ", " + a[1] + ")",
  };
  for (const kind of ["i64", "i32", "u16", "u8", "f64", "f32"]) {
    BUILTIN_CODE["peek_" + kind] = (a) => "$win.mem.peek(\"" + kind + "\", " + a[0] + ", " + a[1] + ")";
    BUILTIN_CODE["poke_" + kind] = (a) => "$win.mem.poke(\"" + kind + "\", " + a[0] + ", " + a[1] + ", " + a[2] + ")";
  }
  // Where the program is, as one number: the line, plus the file times this
  const FILE_STEP = 1000000;

  // Windows functions that may wait. With waiting on, they hand back a Promise, so the page can send keys
  // and show frames while the program waits for its next frame
  const WAITING_EXTERNS = new Set(["kernel32.dll|Sleep", "user32.dll|PeekMessageW"]);
  // Keys in the checked tree that point at types, variables or other functions, not at code inside this one
  const NOT_CODE = new Set(["type", "toType", "structType", "matchType", "variable", "kept", "captured", "fn", "fnInfo", "methods", "ret", "owner", "ownerType"]);

  // What one function's code calls: functions by name, function values, and lambdas written inside it
  function callsIn(body) {
    const found = { calls: new Set(), indirect: false, values: new Set(), lambdas: [] };
    const seen = new Set();
    const walk = (node) => {
      if (node === null || typeof node !== "object" || seen.has(node)) return;
      seen.add(node);
      if (Array.isArray(node)) {
        for (const item of node) walk(item);
        return;
      }
      switch (node.k) {
        case "call":
          if (node.fn && node.builtin !== "callback") found.calls.add(node.fn);
          break;
        case "mcall":
          if (node.fn && !node.arrayOp) found.calls.add(node.fn);
          break;
        case "cvalue":
          found.indirect = true;
          break;
        case "fval":
          found.values.add(node.fn);
          break;
        case "toiface":
          for (const fn of node.methods) found.values.add(fn);
          break;
        case "lambda":
          found.values.add(node.fnInfo);
          found.lambdas.push(node.fnInfo);
          break;
      }
      for (const key of Object.keys(node)) if (!NOT_CODE.has(key)) walk(node[key]);
    };
    walk(body);
    return found;
  }

  // Which functions must be async: those that reach a waiting extern, by name or through a function value
  // everything: tests make every function async, the hardest case for the generated code
  function findWaiting(checked, everything) {
    const waiting = new Set();
    const units = new Map();
    const todo = checked.functions.filter((f) => !f.isLambda);
    if (everything) {
      const all = new Set();
      const walk = [...todo];
      while (walk.length) {
        const fn = walk.pop();
        if (all.has(fn) || fn.dll || !fn.body) continue;
        all.add(fn);
        walk.push(...callsIn(fn.body).lambdas);
      }
      for (const fn of all) waiting.add(fn);
      return { waiting, indirect: true };
    }
    for (const fn of todo) if (fn.dll && WAITING_EXTERNS.has(fn.dll.toLowerCase() + "|" + fn.name)) waiting.add(fn);
    while (todo.length) {
      const fn = todo.pop();
      if (units.has(fn) || fn.dll || !fn.body) continue;
      const found = callsIn(fn.body);
      units.set(fn, found);
      for (const inner of found.lambdas) todo.push(inner);
    }
    let indirect = false;
    for (let changed = true; changed; ) {
      changed = false;
      for (const [fn, found] of units) {
        if (waiting.has(fn)) continue;
        if ((found.indirect && indirect) || [...found.calls].some((c) => waiting.has(c))) {
          waiting.add(fn);
          changed = true;
        }
      }
      if (!indirect && [...units.values()].some((found) => [...found.values].some((v) => waiting.has(v)))) {
        indirect = true;
        changed = true;
      }
    }
    return { waiting, indirect };
  }

  class Gen {
    constructor(checked, fileName, canWait) {
      this.checked = checked;
      this.ty = checked.types;
      this.typeList = [];
      this.typeIndex = new Map();
      this.fileName = fileName;
      this.temp = 0;
      const found = canWait ? findWaiting(checked, canWait === "everything") : { waiting: new Set(), indirect: false };
      this.waiting = found.waiting;
      this.waitsIndirect = found.indirect;
    }
    awaits(fn) {
      return this.waiting.has(fn);
    }
    T(t) {
      if (!this.typeIndex.has(t)) {
        this.typeIndex.set(t, this.typeList.length);
        this.typeList.push(t);
      }
      return "TY[" + this.typeIndex.get(t) + "]";
    }
    tmp(base) {
      return "$" + base + ++this.temp;
    }
    fnName(fn) {
      return "F" + fn.name.replace(/[^A-Za-z0-9_]/g, (c) => "$" + c.charCodeAt(0).toString(16));
    }
    // The line and file of a statement, for run errors
    at(s) {
      return s.line + Math.max(0, s.file || 0) * FILE_STEP;
    }
    intLiteral(v) {
      if (v >= -9007199254740991n && v <= 9007199254740991n) return v < 0n ? "(" + v + ")" : String(v);
      return "(" + BigInt.asIntN(64, v) + "n)";
    }

    program() {
      const out = [];
      out.push("\"use strict\";");
      out.push("const {add: $add, sub: $sub, mul: $mul, div: $div, mod: $mod, ai: $ai, aiCheck: $aiCheck, si: $si, byteAt: $byte, pop: $pop, f2i: $f2i, i2f: $i2f, s2i: $s2i, s2f: $s2f, fmtFloat: $ff, show: $show, hashOf: $hash} = $rt;");
      out.push("let $L = 0, $sp = 0; const $fn = [\"\"], $ln = [0];");
      for (const g of this.checked.globals) out.push("let " + g.js + ";");
      const fns = this.checked.functions.filter((f) => !f.isLambda && f.typeParams.length === 0 && (!f.owner || f.ownerType));
      for (const fn of fns) out.push(fn.dll ? this.extern(fn) : this.func(fn));
      const setup = this.checked.setup;
      out.push("return {");
      if (this.waiting.size > 0) out.push("  async run() { " + (setup ? "await " + this.fnName(setup) + "(); " : "") + "await Fmain(); },");
      else out.push("  run() { " + (setup ? this.fnName(setup) + "(); " : "") + "Fmain(); },");
      out.push("  state() { return { line: $L, sp: $sp, fn: $fn.slice(0, $sp + 1), ln: $ln.slice(0, $sp + 1) }; }");
      out.push("};");
      return out.join("\n");
    }
    // An extern is the playground's stand-in for that Windows function
    extern(fn) {
      const narrow = JSON.stringify(fn.inputs.map((i) => i.narrow || ""));
      return "const " + this.fnName(fn) + " = $win.extern(" + JSON.stringify(fn.dll) + ", " + JSON.stringify(fn.name) + ", " + narrow + ", " + JSON.stringify(fn.retNarrow || "") + ", " + JSON.stringify(fn.ret.k) + ");";
    }
    func(fn) {
      const params = (fn.params || []).map((p) => p.js).join(", ");
      const shown = JSON.stringify(fn.shown || fn.name);
      let body = "$fn[++$sp] = " + shown + "; $ln[$sp] = $L;\n";
      if (fn === this.checked.setup) body += fn.body.map((s) => "$L = " + this.at(s) + "; " + (s.variable ? s.variable.js + " = " : "") + this.value(s.value, s.variable ? s.variable.type : s.value.type) + ";").join("\n");
      else body += this.block(fn.body);
      body += "\n$L = $ln[$sp--];";
      return (this.awaits(fn) ? "async " : "") + "function " + this.fnName(fn) + "(" + params + ") {\n" + body + "\n}";
    }
    // A call, waited for when the function may wait
    waitFor(fn, code) {
      return this.awaits(fn) ? "(await " + code + ")" : code;
    }
    block(stmts) {
      return stmts.map((s) => this.stmt(s)).join("\n");
    }
    stmt(s) {
      const line = "$L = " + this.at(s) + "; ";
      switch (s.k) {
        case "var":
          return line + "let " + s.variable.js + " = " + this.value(s.value, s.variable.type) + ";";
        case "assign":
          return line + this.assign(s);
        case "if": {
          let code = "if (" + this.ex(s.cond) + ") {\n" + this.block(s.body) + "\n}";
          for (const part of s.elifs) code += " else if (($L = " + this.at(part.cond) + ", " + this.ex(part.cond) + ")) {\n" + this.block(part.body) + "\n}";
          if (s.other) code += " else {\n" + this.block(s.other) + "\n}";
          return line + code;
        }
        case "while":
          return "while (" + "($L = " + this.at(s) + ", " + this.ex(s.cond) + ")) {\n" + this.block(s.body) + "\n}";
        case "for": {
          const v = s.variable.js;
          if (s.rangeEnd) {
            const i = this.tmp("i"), e = this.tmp("e");
            return line + "for (let " + i + " = " + this.ex(s.value) + ", " + e + " = " + this.ex(s.rangeEnd) + "; " + i + " < " + e + "; " + i + "++) {\nconst " + v + " = " + i + ";\n" + this.block(s.body) + "\n}";
          }
          const a = this.tmp("a"), k = this.tmp("k");
          return line + "for (let " + a + " = " + this.ex(s.value) + ", " + k + " = 0; " + k + " < " + a + ".length; " + k + "++) {\nconst " + v + " = " + a + "[" + k + "];\n" + this.block(s.body) + "\n}";
        }
        case "match": return line + this.match(s);
        case "try": {
          const saved = this.tmp("s"), err = this.tmp("x");
          let code = "{ const " + saved + " = $sp; try {\n" + this.block(s.body) + "\n} catch (" + err + ") { if (!(" + err + " instanceof $rt.JamoFail)) throw " + err + "; $sp = " + saved + ";\n";
          if (s.variable) code += "let " + s.variable.js + " = " + err + ".words;\n";
          return line + code + this.block(s.other) + "\n} }";
        }
        case "break": return "break;";
        case "continue": return "continue;";
        case "return":
          if (!s.value) return "$L = $ln[$sp--]; return;";
          return line + "{ const $r = " + this.value(s.value, this.retTypeOf(s)) + "; $L = $ln[$sp--]; return $r; }";
        case "print":
          return line + "$io.print(" + this.text(s.value) + ");";
        case "call":
          return line + this.ex(s.value) + ";";
      }
      return "";
    }
    retTypeOf(s) {
      return s.value.type;
    }
    value(e) {
      return this.ex(e);
    }
    match(s) {
      const m = s.kept.js;
      let code = "{ const " + m + " = " + this.ex(s.value) + ";\n";
      const t = s.matchType;
      let first = true;
      for (const part of s.cases) {
        let cond;
        if (t.isData) cond = m + ".$m === " + part.member;
        else cond = m + " === " + this.ex(part.value);
        code += (first ? "if (" : " else if (") + cond + ") {\n";
        if (t.isData && part.binds) for (const b of part.binds) code += "let " + b.variable.js + " = " + m + ".$v[" + b.index + "];\n";
        code += this.block(part.body) + "\n}";
        first = false;
      }
      if (s.other) code += first ? "{\n" + this.block(s.other) + "\n}" : " else {\n" + this.block(s.other) + "\n}";
      return code + " }";
    }
    opCode(type, op, a, b) {
      if (type === this.ty.INT) return "$" + { "+": "add", "-": "sub", "*": "mul", "/": "div", "%": "mod" }[op] + "(" + a + ", " + b + ")";
      return "(" + a + " " + op + " " + b + ")";
    }
    assign(s) {
      if (!s.target) {
        const v = s.variable.js;
        if (s.op) return v + " = " + this.opCode(s.variable.type, s.op, v, this.ex(s.value)) + ";";
        return v + " = " + this.ex(s.value) + ";";
      }
      const t = s.target;
      if (t.k === "field") {
        const o = this.tmp("o");
        const f = o + ".f_" + t.name;
        const value = this.ex(s.value);
        return "{ const " + o + " = " + this.ex(t.left) + "; " + f + " = " + (s.op ? this.opCode(t.type, s.op, f, value) : value) + "; }";
      }
      const a = this.tmp("a"), i = this.tmp("i");
      const value = this.ex(s.value);
      const item = a + "[" + i + "]";
      if (s.op) return "{ const " + a + " = " + this.ex(t.left) + ", " + i + " = " + this.ex(t.right) + "; $ai(" + a + ", " + i + "); const $v = " + value + "; $aiCheck(" + a + ", " + i + "); " + item + " = " + this.opCode(t.type, s.op, item, "$v") + "; }";
      return "{ const " + a + " = " + this.ex(t.left) + ", " + i + " = " + this.ex(t.right) + ", $v = " + value + "; " + a + "[$aiCheck(" + a + ", " + i + ")] = $v; }";
    }
    // A value as text, for print and f-strings
    text(e) {
      const t = e.type;
      if (t === this.ty.STRING) return this.ex(e);
      if (t === this.ty.INT) return "String(" + this.ex(e) + ")";
      if (t === this.ty.FLOAT) return "$ff(" + this.ex(e) + ")";
      if (t === this.ty.BOOL) return "(" + this.ex(e) + " ? \"true\" : \"false\")";
      return "$show(" + this.ex(e) + ", " + this.T(t) + ")";
    }
    args(list) {
      return list.map((a) => this.ex(a)).join(", ");
    }
    ex(e) {
      const ty = this.ty;
      switch (e.k) {
        case "num": return this.intLiteral(e.value);
        case "float": {
          const text = String(e.value);
          return text.includes("e") ? "(" + text + ")" : text;
        }
        case "bool": return e.value ? "true" : "false";
        case "str": return JSON.stringify(e.value);
        case "fstr": return "(\"\"" + e.parts.map((p) => " + " + this.text(p)).join("") + ")";
        case "array": return "[" + this.args(e.items) + "]";
        case "name": return e.variable.js;
        case "fval": return this.fnName(e.fn);
        case "enumv": return String(e.member);
        case "data": return "{$t: " + this.T(e.type) + ", $m: " + e.member + ", $v: [" + this.args(e.args) + "]}";
        case "struct": return "{$t: " + this.T(e.structType) + e.fields.map((f) => ", f_" + f.name + ": " + this.ex(f.value)).join("") + "}";
        case "field": return this.ex(e.left) + ".f_" + e.name;
        case "mcall":
          if (e.arrayOp === "add") return this.ex(e.left) + ".push(" + this.ex(e.args[0]) + ")";
          if (e.arrayOp === "pop") return "$pop(" + this.ex(e.left) + ")";
          return this.waitFor(e.fn, this.fnName(e.fn) + "(" + this.ex(e.left) + (e.args.length ? ", " + this.args(e.args) : "") + ")");
        case "cvalue": {
          const code = "(" + this.ex(e.left) + ")(" + this.args(e.args) + ")";
          return this.waitsIndirect ? "(await " + code + ")" : code;
        }
        case "call":
          if (e.builtin === "hash_of") return "$hash(" + this.ex(e.args[0]) + ", " + (e.args[0].type === ty.STRING) + ")";
          if (e.builtin === "callback") return "$win.callback(" + this.fnName(e.fn) + ")";
          if (e.builtin) return BUILTIN_CODE[e.builtin](e.args.map((a) => this.ex(a)));
          return this.waitFor(e.fn, this.fnName(e.fn) + "(" + this.args(e.args) + ")");
        case "lambda": return this.lambda(e);
        case "index":
          if (e.left.type === ty.STRING) return "$si(" + this.ex(e.left) + ", " + this.ex(e.right) + ")";
          return "$ai(" + this.ex(e.left) + ", " + this.ex(e.right) + ")";
        case "len": return this.ex(e.left) + ".length";
        case "convert": return this.convert(e);
        case "neg":
          if (e.left.k === "num") return this.intLiteral(-e.left.value);
          if (e.type === ty.INT) return "$sub(0, " + this.ex(e.left) + ")";
          return "(-" + this.ex(e.left) + ")";
        case "not": return "(!" + this.ex(e.left) + ")";
        case "bin": return this.binary(e);
        case "toiface": {
          const s = this.tmp("s");
          const fields = e.type.fields.map((field, i) => {
            const fn = e.methods[i];
            const inputs = fn.inputs.slice(1).map((_, k) => "$a" + k).join(", ");
            return ", f_" + field.name + ": (" + inputs + ") => " + this.fnName(fn) + "(" + s + (inputs ? ", " + inputs : "") + ")";
          });
          return "((" + s + ") => ({$t: " + this.T(e.type) + fields.join("") + "}))(" + this.ex(e.inner) + ")";
        }
      }
      throw new Error("The playground can't run a " + e.k + " yet.");
    }
    convert(e) {
      const ty = this.ty;
      const from = e.left.type;
      const to = e.toType;
      const x = this.ex(e.left);
      if (to === ty.STRING) return this.text(e.left);
      if (to === ty.INT) return from === ty.FLOAT ? "$f2i(" + x + ")" : from === ty.STRING ? "$s2i(" + x + ")" : x;
      if (to === ty.FLOAT) return from === ty.INT ? "$i2f(" + x + ")" : from === ty.STRING ? "$s2f(" + x + ")" : x;
      return x;
    }
    binary(e) {
      const ty = this.ty;
      const a = this.ex(e.left);
      const b = this.ex(e.right);
      switch (e.op) {
        case "and": return "(" + a + " && " + b + ")";
        case "or": return "(" + a + " || " + b + ")";
        case "==": return "(" + a + " === " + b + ")";
        case "!=": return "(" + a + " !== " + b + ")";
        case "<":
        case ">":
        case "<=":
        case ">=":
          return "(" + a + " " + e.op + " " + b + ")";
      }
      if (e.left.type === ty.STRING) return "(" + a + " + " + b + ")";
      return this.opCode(e.left.type, e.op, a, b);
    }
    lambda(e) {
      const fn = e.fnInfo;
      const params = fn.params.map((p) => p.js).join(", ");
      const body = "$fn[++$sp] = " + JSON.stringify(fn.name) + "; $ln[$sp] = $L;\n" + this.block(fn.body) + "\n$L = $ln[$sp--];";
      const code = (this.awaits(fn) ? "async " : "") + "function (" + params + ") {\n" + body + "\n}";
      if (fn.captured.length === 0) return "(" + code + ")";
      return "((" + fn.captured.map((c) => c.inner.js).join(", ") + ") => " + code + ")(" + fn.captured.map((c) => (c.outer ? c.outer.js : "undefined")).join(", ") + ")";
    }
  }

  // --- Compiling and running ---

  // The built-in libraries that work here. The rest need windows, sound, gamepads or the internet
  const WORKING_LIBRARIES = ["builder", "bytes", "dict", "files", "grid", "json", "list", "log", "map", "math", "maybe", "png", "term", "test", "text", "time", "timer", "vec"];
  // These need a window, so only the playground page has them, where the program can wait between frames
  const WINDOW_LIBRARIES = ["window", "gfx", "sprite", "particles", "ui", "g3d", "gamepad", "sound"];
  let allowedLibraries = WORKING_LIBRARIES;
  const BUILT_IN_LABEL = " (built in)";
  const lowerAscii = (text) => text.replace(/[A-Z]+/g, (s) => s.toLowerCase());

  // Loads the main file and every file it uses, once each, like compiler/modules.jamo. The playground's only
  // file of its own is the main one, and the built-in libraries come from JamoLang.LIBRARIES
  function load(program, errors, fileName, source) {
    const libraries = J.LIBRARIES || {};
    const files = [{ name: fileName, text: source, builtin: false }];
    const seen = new Map([[lowerAscii(fileName), 0]]);
    const edges = [];
    const withAs = [0];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      program.uses = [];
      program.fileNames.push(f.builtin ? f.name + BUILT_IN_LABEL : f.name);
      J.parseFile(program, errors, program.fileNames[i], f.text);
      if (errors.count() > 0) return false;
      for (const use of program.uses) {
        const at = (spot, words, hint) => errors.add(spot.line, spot.column, spot.length, use.file, words, hint || "");
        if (Object.prototype.hasOwnProperty.call(libraries, use.path)) {
          if (use.alias !== "") {
            at(use.aliasSpot, "Built-in libraries can't be used with as.");
            continue;
          }
          const library = use.path.replace(/\.jamo$/, "");
          if (!allowedLibraries.includes(library) && WINDOW_LIBRARIES.includes(library)) {
            at(use, use.path + " opens a window, so it only runs on the playground page.", "Open it at jamolang.online/playground, where windows, drawing and sound work.");
            continue;
          }
          if (!allowedLibraries.includes(library)) {
            at(use, use.path + " needs Windows itself, so it doesn't work in the playground.", "The playground has " + allowedLibraries.join(", ") + ". Programs using the rest run with jamo.exe on Windows.");
            continue;
          }
          const key = "built in:" + use.path;
          if (!seen.has(key)) {
            seen.set(key, files.length);
            files.push({ name: use.path, text: J.toBytes(libraries[use.path]), builtin: true });
            withAs.push(0);
          }
          edges.push([i, seen.get(key)]);
          continue;
        }
        const written = use.path;
        const dot = written.lastIndexOf(".");
        if (dot <= written.search(/[^\\/]*$/) || lowerAscii(written.slice(dot)) !== ".jamo") {
          at(use, "use needs a file that ends in .jamo.");
          continue;
        }
        // Paths are worked out from the folder the main file is in, which here holds only the main file
        const parts = [];
        let outside = /^([A-Za-z]:|[\\/])/.test(written);
        for (const part of written.split(/[\\/]/)) {
          if (part === "" || part === ".") continue;
          if (part === "..") {
            if (parts.length === 0) outside = true;
            else parts.pop();
          } else parts.push(part);
        }
        if (outside) {
          at(use, "This file is outside the program's folder, so it can't be used.");
          continue;
        }
        const key = lowerAscii(parts.join("\\"));
        if (!seen.has(key)) {
          const close = J.closestName(use.path, Object.keys(libraries).sort());
          at(use, "I can't find a file called " + use.path + ".", close === "" ? "It looks in the same folder as the file using it."
            : "Did you mean " + close + "? It looks in the same folder as the file using it, and in Jamo's own libraries.");
          continue;
        }
        const target = seen.get(key);
        const how = use.alias === "" ? 1 : 2;
        if (target === 0 && how === 2) {
          at(use.aliasSpot, "The main file can't be used with as.");
          continue;
        }
        edges.push([i, target]);
      }
      if (errors.count() > 0) return false;
    }
    // Each file's variables are set up after those of the files it uses
    const done = files.map(() => false);
    const order = [];
    const visit = (file) => {
      if (done[file]) return;
      done[file] = true;
      for (const [from, to] of edges) if (from === file) visit(to);
      order.push(file);
    };
    visit(0);
    program.setupOrder = order;
    return true;
  }

  // problems lists each error and warning in the main file with its spot, for marking them in an editor
  // options.windows: allow window, gfx and the rest, and let the program wait between frames (run gives back a Promise)
  function compile(sourceText, fileName, checkOnly, options) {
    const windows = !!(options && options.windows);
    allowedLibraries = windows ? WORKING_LIBRARIES.concat(WINDOW_LIBRARIES) : WORKING_LIBRARIES;
    const errors = new J.Errors();
    const program = J.newProgram();
    const listed = (list, kind) => list.map((m) => ({ kind, file: m.file, line: m.line, column: m.column, length: m.length, words: m.words, hint: m.hint }));
    const refused = () => ({ ok: false, errors: errors.text(), warnings: "", problems: listed(errors.messages, "error") });
    if (!load(program, errors, fileName, J.toBytes(sourceText))) return refused();
    const checked = J.check(program, errors);
    if (errors.count() > 0) return refused();
    const problems = listed(errors.warnings, "warning");
    if (checkOnly) return { ok: true, errors: "", warnings: errors.warningsText(), problems };
    const gen = new Gen(checked, fileName, windows && options.everythingWaits ? "everything" : windows);
    const code = gen.program();
    return { ok: true, errors: "", warnings: errors.warningsText(), problems, code, types: gen.typeList, fileName, fileNames: program.fileNames };
  }

  // io: write(bytes) for printed text, stdin (text), args ([text]), files (Map of path to bytes to start with),
  // disk (a JamoLang.Disk to keep files between runs), sleep(ms) to wait another way
  function run(compiled, io) {
    const stdin = J.toBytes(io.stdin || "");
    let stdinAt = 0;
    const disk = io.disk || new J.Disk();
    if (io.files) for (const [path, data] of io.files) disk.write(J.toBytes(path), data);
    let buffer = "";
    const flushAt = io.flushAt || 4096;
    // With flushMs, slow printing still shows up while the program runs
    let printsSinceLook = 0;
    let lastFlush = Date.now();
    const flush = () => {
      if (buffer.length > 0) io.write(buffer);
      buffer = "";
      lastFlush = Date.now();
    };
    const ioObject = {
      print(text) {
        buffer += text + "\n";
        if (buffer.length >= flushAt || (io.flushMs && ++printsSinceLook >= 16 && ((printsSinceLook = 0), Date.now() - lastFlush >= io.flushMs))) {
          io.write(buffer);
          buffer = "";
          lastFlush = Date.now();
        }
      },
      input() {
        if (stdinAt >= stdin.length) return "";
        let end = stdin.indexOf("\n", stdinAt);
        if (end < 0) end = stdin.length;
        let line = stdin.slice(stdinAt, end);
        stdinAt = end + 1;
        if (line.endsWith("\r")) line = line.slice(0, -1);
        return line;
      },
      args: () => (io.args || []).map(J.toBytes),
      readFile(path) {
        const data = disk.read(path);
        if (data === null) fail("can't read the file " + path + ".");
        return data;
      },
      writeFile(path, text) {
        if (!disk.write(path, text)) fail("can't write the file " + path + ".");
      },
      exists: (path) => disk.isFile(path) || disk.isFolder(path),
    };
    // Text written straight to the console, like WriteFile does, goes after what print has waiting
    const machine = J.newMachine({ disk, flush, sleep: io.sleep, canWait: !!io.canWait, screen: io.screen, out: (text) => ((buffer += text), buffer.length >= flushAt && flush()) }, fail);
    const win = {
      mem: machine.mem,
      extern: (dll, name, narrow, answerNarrow, answerKind) => J.externFunction(machine, { dll, name }, narrow, answerNarrow, answerKind),
      callback(fn) {
        machine.callbacks.push(fn);
        return J.CALLBACK_START + (machine.callbacks.length - 1) * 16;
      },
    };
    const rt = { add, sub, mul, div, mod, ai, aiCheck, si, byteAt, pop, f2i, i2f, s2i, s2f, fmtFloat, show, hashOf, fail, JamoFail };
    const made = new Function("$rt", "$io", "TY", "$win", compiled.code)(rt, ioObject, compiled.types, win);
    const names = compiled.fileNames || [compiled.fileName];
    const where = (code) => names[Math.floor(code / FILE_STEP)] + " line " + (code % FILE_STEP);
    let result = { exitCode: 0, error: "" };
    const finish = () => {
      flush();
      if (machine.screen) machine.screen.end();
      result.disk = disk;
      return result;
    };
    const failed = (e) => {
      const state = made.state();
      if (e instanceof JamoFail || e instanceof J.JamoStop) {
        let text = where(state.line) + ": Error: " + e.words + "\n";
        for (let k = state.sp; k >= 2; k--) text += "    called from " + state.fn[k - 1] + ", " + where(state.ln[k]) + "\n";
        result = { exitCode: 1, error: text };
      } else if (e instanceof J.JamoExit) {
        result = { exitCode: e.code, error: "" };
      } else if (e instanceof RangeError && /call stack/i.test(e.message)) {
        result = { exitCode: -1073741571, error: where(state.line) + ": the program ran out of stack, which usually means a function kept calling itself.\n" };
      } else throw e;
    };
    let running;
    try {
      running = made.run();
    } catch (e) {
      failed(e);
    }
    // A program that waits gives back a Promise, and so does run
    if (running && typeof running.then === "function") {
      return running.then(finish, (e) => {
        failed(e);
        return finish();
      });
    }
    return finish();
  }

  Object.assign(J, { compile, run, fmtFloat, JamoFail });
})();
