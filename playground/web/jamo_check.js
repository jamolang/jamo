// Jamo in the browser, part 2: types and the checker. A port of compiler/checker.jamo, with the same words in
// its messages. It works out every expression's type and what each name means, for jamo_run.js to turn into code.
(function () {
  "use strict";
  const J = (globalThis.JamoLang = globalThis.JamoLang || {});

  // --- Types ---
  // Each type is one object, found by its name, so == compares types

  class Types {
    constructor() {
      this.byName = new Map();
      this.INT = this.make("int", { kind: "int" });
      this.FLOAT = this.make("float", { kind: "float" });
      this.BOOL = this.make("bool", { kind: "bool" });
      this.STRING = this.make("string", { kind: "string" });
      this.NOTHING = this.make("nothing", { kind: "nothing" });
      this.UNKNOWN = this.make("unknown", { kind: "unknown" });
    }
    make(name, more) {
      let t = this.byName.get(name);
      if (!t) {
        t = Object.assign({ name, kind: "named", isStruct: false, isEnum: false, isData: false, isArray: false, isFunction: false, fields: [], members: [] }, more);
        this.byName.set(name, t);
      }
      return t;
    }
    named(name) {
      return this.make(name, {});
    }
    arrayOf(elem) {
      return this.make("[" + elem.name + "]", { kind: "array", isArray: true, elem });
    }
    funcOf(args, ret) {
      const name = "func(" + args.map((a) => a.name).join(", ") + ")" + (ret === this.NOTHING ? "" : ": " + ret.name);
      return this.make(name, { kind: "func", isFunction: true, args, ret });
    }
    generic(base, args) {
      return this.make(base + "<" + args.map((a) => a.name).join(", ") + ">", { isGeneric: true, base, args });
    }
  }

  // --- Helpers for messages ---

  const MOST_DIFFERENT_LETTERS = 2;
  const MATCH_NUMBERS = "Use float(x) or int(x) to make them match.";
  const BUILTINS = new Set(["input", "args", "read_file", "write_file", "exists", "fail", "byte", "callback", "wide", "memory", "memory_text", "peek_i64", "peek_i32", "peek_u16", "peek_u8", "peek_f64", "peek_f32", "poke_i64", "poke_i32", "poke_u16", "poke_u8", "poke_f64", "poke_f32", "hash_of", "jamo_frame", "jamo_task_switch"]);
  const NOT_HERE = new Set(["jamo_frame", "jamo_task_switch"]);
  const MOST_EXTERN_INPUTS = 16;
  const MOST_CALLBACK_INPUTS = 4;
  const BUILT_IN_LABEL = " (built in)";
  const isBuiltinName = (name) => name.length > BUILT_IN_LABEL.length && name.endsWith(BUILT_IN_LABEL);
  const SETUP_NAME = "(setup)";
  const MOST_GENERIC_COPIES = 500;

  function lettersDifferent(a, b) {
    let row = [];
    for (let j = 0; j <= b.length; j++) row.push(j);
    for (let i = 1; i <= a.length; i++) {
      let diagonal = row[0];
      row[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const above = row[j];
        let best = Math.min(above + 1, row[j - 1] + 1);
        const change = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
        if (diagonal + change < best) best = diagonal + change;
        row[j] = best;
        diagonal = above;
      }
    }
    return row[b.length];
  }

  // Jamo sorts by bytes, like sort_strings
  const byBytes = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

  function closest(name, options) {
    let best = "";
    let bestScore = MOST_DIFFERENT_LETTERS + 1;
    for (const option of options) {
      if (option.includes(" (in ")) continue;
      const score = lettersDifferent(name, option);
      if (score < bestScore && score < Math.max(name.length, option.length)) {
        best = option;
        bestScore = score;
      }
    }
    return best;
  }
  const didYouMean = (close, otherwise) => (close === "" ? otherwise : "Did you mean " + close + "?");
  J.closestName = (name, options) => closest(name, options);
  // "Player has x, y and speed.", for up to 8 fields, or ""
  function fieldListWords(owner, fields) {
    if (fields.length === 0 || fields.length > 8) return "";
    let words = fields[0];
    for (let i = 1; i < fields.length; i++) words += (i === fields.length - 1 ? " and " : ", ") + fields[i];
    return owner + " has " + words + ".";
  }

  // Functions built into the language, for "Did you mean" when a call has a typo
  const BUILTIN_FUNCTION_NAMES = ["print", "len", "int", "float", "string", "input", "args", "read_file", "write_file", "exists", "fail"];
  // What a name from another language is called in Jamo
  const OTHER_LANGUAGE_NAMES = {
    length: "len", size: "len", count: "len", strlen: "len", println: "print", printf: "print", echo: "print", puts: "print",
    str: "string", to_string: "string", tostring: "string", parse_int: "int", parseint: "int", atoi: "int", parse_float: "float",
    readline: "input", read_line: "input", raw_input: "input",
  };
  const otherLanguageName = (name) => (Object.prototype.hasOwnProperty.call(OTHER_LANGUAGE_NAMES, name) ? OTHER_LANGUAGE_NAMES[name] : "");
  // The built-in library that makes a function, like math.jamo for sqrt; the plain libraries win, like libraries/embed.py
  const FIRST_CHOICE = ["math.jamo", "text.jamo", "list.jamo", "dict.jamo", "files.jamo", "time.jamo"];
  let libraryFunctions = null;
  function libraryWithFunction(name) {
    if (!libraryFunctions) {
      libraryFunctions = new Map();
      const libraries = J.LIBRARIES || {};
      const names = Object.keys(libraries).sort((a, b) => (FIRST_CHOICE.includes(a) === FIRST_CHOICE.includes(b) ? byBytes(a, b) : FIRST_CHOICE.includes(a) ? -1 : 1));
      for (const library of names) {
        for (const match of libraries[library].matchAll(/^(?:extern "[^"]*" )?func ([a-z_][a-z0-9_]*)\s*[(<]/gm)) {
          if (!libraryFunctions.has(match[1])) libraryFunctions.set(match[1], library);
        }
      }
    }
    return libraryFunctions.get(name) || "";
  }
  // How to turn one plain type into another, for a value of the wrong type
  function convertHint(ty, wanted, got) {
    if (wanted === ty.FLOAT && got === ty.INT) return "Use float(x), or write a whole number with .0, like 5.0.";
    if (wanted === ty.INT && got === ty.FLOAT) return "Use int(x) to drop the part after the point.";
    if (wanted === ty.STRING && (got === ty.INT || got === ty.FLOAT)) return "Use string(x) to turn it into text.";
    if ((wanted === ty.INT || wanted === ty.FLOAT) && got === ty.STRING) return "To read a number from text, use int(x) or float(x).";
    return "";
  }
  const countWords = (n) => (n === 1 ? "1 input" : n + " inputs");
  const typeWords = (n) => (n === 1 ? "1 type" : n + " types");
  const valueWords = (n, one, many) => n + (n === 1 ? one : many);
  const isNumber = (t, ty) => t === ty.INT || t === ty.FLOAT;

  function numberText(value) {
    return String(value);
  }

  // --- The checker ---

  class Checker {
    constructor(program, errors) {
      this.program = program;
      this.errors = errors;
      this.ty = new Types();
      this.names = new Map();
      this.functions = new Map();
      this.functionList = [];
      this.genericFunctions = new Map();
      this.genericMethods = new Map();
      this.genericStructs = new Map();
      this.structs = new Map();
      this.enums = new Map();
      this.constants = new Map();
      this.constantState = new Map();
      this.globalOrder = new Map();
      this.globalVars = new Map();
      this.globalList = [];
      this.settingUp = -1;
      this.user = "";
      this.callsBy = new Map();
      this.readsBy = new Map();
      this.scopes = [];
      this.lambdas = [];
      this.missingWindows = [];
      this.lambdaCount = 0;
      this.loopsOpen = 0;
      this.current = null;
      this.typeMap = null;
      this.nextId = 0;
      this.copiesMade = 0;
      this.copyOf = new Map();
      this.warnedPatterns = new Set();
      this.madeFrom = new Map();
      this.pointedAt = new Set();
      this.quiet = false;
      this.interfaces = new Set();
      this.typeOrder = [];
    }

    add(line, column, length, file, words, hint) {
      this.errors.add(line, column, length, file, words, hint);
    }
    addAt(e, words, hint) {
      this.errors.add(e.line, e.column, e.length, e.file, words, hint);
    }
    withArticle(t) {
      const name = t.name;
      if (t === this.ty.NOTHING || t === this.ty.UNKNOWN) return name;
      return ("aeiouAEIOU".includes(name[0]) ? "an " : "a ") + name;
    }
    jsName(base) {
      this.nextId++;
      return "v" + this.nextId + "_" + base.replace(/[^A-Za-z0-9_]/g, "_");
    }

    // Turns a type as written into a Type. Inside a generic's copy, its type names mean the copy's types
    resolve(t) {
      const ty = this.ty;
      switch (t.k) {
        case "int": return ty.INT;
        case "float": return ty.FLOAT;
        case "bool": return ty.BOOL;
        case "string": return ty.STRING;
        case "nothing": return ty.NOTHING;
        case "array": return ty.arrayOf(this.resolve(t.elem));
        case "func": return ty.funcOf(t.args.map((a) => this.resolve(a)), this.resolve(t.ret));
        case "named":
          if (!t.args || t.args.length === 0) {
            if (this.typeMap && this.typeMap.has(t.name)) return this.typeMap.get(t.name);
            return ty.named(t.name);
          }
          return ty.generic(t.name, t.args.map((a) => this.resolve(a)));
      }
      return ty.UNKNOWN;
    }

    isKnown(t) {
      if (t.isFunction) return t.args.every((a) => this.isKnown(a)) && this.isKnown(t.ret);
      if (t.isArray) return this.isKnown(t.elem);
      if (t.kind !== "named") return true;
      return t.isStruct || t.isEnum;
    }

    claimName(name, spot, word) {
      if (BUILTINS.has(name)) {
        this.add(spot.line, spot.column, spot.length, spot.file, name + " is built into Jamo, so this needs a different name.", "");
        return false;
      }
      if (!this.names.has(name)) {
        this.names.set(name, { word, line: spot.line, file: spot.file });
        return true;
      }
      const other = this.names.get(name);
      if (other.file !== spot.file) this.add(spot.line, spot.column, spot.length, spot.file, name + " is used in both " + this.errors.files[other.file].name + " and " + this.errors.files[spot.file].name + ".", "Each name can only be used once in a program, so rename one of them.");
      else this.add(spot.line, spot.column, spot.length, spot.file, "There's already a " + other.word + " called " + name + ", on line " + other.line + ".", "Give this one a different name.");
      return false;
    }

    // --- The whole program ---

    check() {
      const p = this.program;
      this.checkStructs();
      this.checkEnums();
      for (const decl of p.structs) if (decl.typeParams.length > 0) this.checkTypeParams(decl.typeParams);
      for (const decl of p.consts) if (this.claimName(decl.name, decl, "constant")) this.constants.set(decl.name, decl);
      for (const decl of p.consts) if (this.constants.get(decl.name) === decl) this.checkConstant(decl);
      const kept = [];
      for (const fn of p.functions) {
        if (fn.typeParams.length > 0) {
          this.addGenericFunction(fn);
          continue;
        }
        // A repeat of an extern is the same Windows function, so only the first one is kept
        if (this.externRepeat(fn)) continue;
        if (this.claimName(fn.name, fn, "function")) {
          this.functions.set(fn.name, fn);
          this.functionList.push(fn);
          kept.push(fn);
        }
      }
      this.makeSetup();
      this.checkMain();
      for (const decl of p.structs) {
        if (decl.typeParams.length > 0) continue;
        for (const field of decl.fields) this.checkTypeExists(field.resolved, field);
      }
      for (const decl of p.structs) if (decl.typeParams.length === 0) this.checkStructIsntEndless(this.ty.named(decl.name), decl.name, decl);
      for (const decl of p.enums) for (const carried of decl.carried) for (const field of carried) if (field.resolved) this.checkTypeExists(field.resolved, field);
      if (this.setup) this.checkSetup(this.setup);
      // Copies of generic functions join the end of the list as they're needed, and get checked in turn
      for (let i = 0; i < this.functionList.length; i++) {
        const fn = this.functionList[i];
        if (fn === this.setup || fn.isLambda) continue;
        this.checkFunction(fn);
      }
      if (this.setup) this.checkSetupOrder(this.setup);
      // Mistakes jamo.exe would find come first, since the program needs those fixed on Windows too
      if (this.errors.count() === 0) for (const fn of this.missingWindows) this.add(fn.line, fn.column, fn.length, fn.file, "The playground doesn't have " + fn.name + " from " + fn.dll + ", since it isn't running on Windows.", "Try this program with jamo.exe on Windows.");
      return { functions: this.functionList, setup: this.setup, globals: this.globalList, types: this.ty };
    }

    // --- Windows functions ---

    isBuiltinFile(file) {
      return file >= 0 && isBuiltinName(this.errors.files[file].name);
    }
    externInputType(fn, i) {
      return fn.inputs[i].narrow || this.resolve(fn.inputs[i].type).name;
    }
    externAnswerType(fn) {
      return fn.retNarrow || this.resolve(fn.ret).name;
    }
    // How two externs with one name differ, or "" when they're the same function
    externDifference(first, again) {
      if (first.dll !== again.dll) return "it comes from " + again.dll + " here but " + first.dll + " there";
      if (first.inputs.length !== again.inputs.length) return "it takes " + countWords(again.inputs.length) + " here but " + countWords(first.inputs.length) + " there";
      for (let i = 0; i < first.inputs.length; i++) {
        const here = this.externInputType(again, i);
        const there = this.externInputType(first, i);
        if (here !== there) return "its input " + (i + 1) + " is " + here + " here but " + there + " there";
      }
      const here = this.externAnswerType(again);
      const there = this.externAnswerType(first);
      if (here !== there) return "it answers with " + here + " here but " + there + " there";
      return "";
    }
    // True when this extern repeats an earlier one, so it's left out. A different one gets an error that says
    // how it differs, on the program's own line rather than a built-in library's
    externRepeat(fn) {
      if (fn.dll === "" || !this.functions.has(fn.name)) return false;
      const first = this.functions.get(fn.name);
      if (first.dll === "") return false;
      if (this.externDifference(first, fn) === "") return true;
      let mine = fn;
      let other = first;
      if (this.isBuiltinFile(fn.file) && !this.isBuiltinFile(first.file)) {
        mine = first;
        other = fn;
        // The library keeps its own, so its calls give no extra errors
        this.functions.set(fn.name, fn);
        this.functionList[this.functionList.indexOf(first)] = fn;
      }
      const where = other.file !== mine.file ? "in " + this.errors.files[other.file].name + " line " : "on line ";
      this.add(mine.line, mine.column, mine.length, mine.file, mine.name + " is already declared " + where + other.line + ", and this one is different: " + this.externDifference(other, mine) + ".", "An extern can be declared again only if its DLL, inputs and answer are exactly the same.");
      return true;
    }
    checkExtern(fn) {
      const ty = this.ty;
      const before = this.errors.count();
      if (fn.name === "main") this.add(fn.line, fn.column, fn.length, fn.file, "main can't be an extern function.", "");
      if (fn.inputs.length > MOST_EXTERN_INPUTS) this.add(fn.line, fn.column, fn.length, fn.file, "An extern function can take up to 16 inputs.", "");
      for (const input of fn.inputs) {
        const t = this.resolve(input.type);
        if (t !== ty.INT && t !== ty.FLOAT && t !== ty.BOOL) this.add(input.line, input.column, input.length, fn.file, "An extern function's inputs can be int, i32, float, f32 or bool, but this is " + this.withArticle(t) + ".", "Pass text with wide(text), and other things with memory( ) and poke.");
      }
      const answer = this.resolve(fn.ret);
      if (answer !== ty.NOTHING && answer !== ty.INT && answer !== ty.FLOAT && answer !== ty.BOOL) this.add(fn.line, fn.column, fn.length, fn.file, "An extern function can answer with int, i32, float, f32 or bool, but this is " + this.withArticle(answer) + ".", "");
      // The playground only has the Windows functions it has a stand-in for
      if (this.errors.count() === before && J.windowsHas && !J.windowsHas(fn.dll, fn.name)) this.missingWindows.push(fn);
    }
    // A name made with private can only be used in the file it's made in
    checkPrivate(name, spot) {
      if (spot.file < 0 || this.isBuiltinFile(spot.file)) return;
      for (const made of this.program.privates) {
        if (made.name !== name) continue;
        if (made.file !== spot.file) this.add(spot.line, spot.column, spot.length, spot.file, name + " is private to " + this.errors.files[made.file].name + ", so only that file can use it.", "To share it, take away private where it's made.");
        return;
      }
    }

    checkStructs() {
      for (const decl of this.program.structs) {
        if (!this.claimName(decl.name, decl, "struct")) continue;
        for (let a = 0; a < decl.fields.length; a++) {
          for (let b = 0; b < a; b++) {
            if (decl.fields[b].name === decl.fields[a].name) {
              const f = decl.fields[a];
              this.add(f.line, f.column, f.length, decl.file, "There's already a field called " + f.name + " in this struct.", "");
            }
          }
        }
        if (decl.typeParams.length > 0) {
          this.genericStructs.set(decl.name, decl);
          continue;
        }
        this.structs.set(decl.name, decl);
        const t = this.ty.named(decl.name);
        t.isStruct = true;
        t.decl = decl;
        decl.type = t;
        if (decl.isInterface) {
          t.isInterface = true;
          this.interfaces.add(decl.name);
        }
      }
      // Field types only once every struct has its name
      for (const decl of this.program.structs) {
        if (decl.typeParams.length > 0) continue;
        for (const f of decl.fields) f.resolved = this.resolve(f.type);
        if (decl.type) decl.type.fields = decl.fields.map((f) => ({ name: f.name, type: f.resolved }));
      }
    }

    checkEnums() {
      for (const decl of this.program.enums) {
        if (!this.claimName(decl.name, decl, "enum")) continue;
        this.enums.set(decl.name, decl);
        if (decl.members.length === 0) this.add(decl.line, decl.column, decl.length, decl.file, "An enum needs at least one member.", "");
        for (let a = 0; a < decl.members.length; a++) {
          for (let b = 0; b < a; b++) {
            if (decl.members[b] === decl.members[a]) {
              const s = decl.memberSpots[a];
              this.add(s.line, s.column, s.length, decl.file, "There's already a member called " + decl.members[a] + " in this enum.", "");
            }
          }
        }
        const t = this.ty.named(decl.name);
        t.decl = decl;
        decl.type = t;
        t.members = decl.members;
        const carries = decl.carried.some((c) => c.length > 0);
        if (!carries) {
          t.isEnum = true;
          continue;
        }
        t.isStruct = true;
        t.isData = true;
        t.carried = [];
        for (let m = 0; m < decl.members.length; m++) {
          const carried = decl.carried[m];
          for (let j = 0; j < carried.length; j++) {
            for (let k = 0; k < j; k++) {
              if (carried[k].name === carried[j].name) this.add(carried[j].line, carried[j].column, carried[j].length, decl.file, decl.members[m] + " already carries something called " + carried[j].name + ".", "");
            }
          }
        }
      }
      for (const decl of this.program.enums) {
        if (!decl.type || !decl.type.isData) continue;
        decl.type.carried = decl.carried.map((list) => list.map((f) => ({ name: f.name, type: (f.resolved = this.resolve(f.type)) })));
      }
    }

    carriedWords(t, member) {
      const m = t.members.indexOf(member);
      return t.carried[m].map((f) => f.name + ": " + f.type.name).join(", ");
    }

    checkTypeParams(params) {
      for (let i = 0; i < params.length; i++) {
        const p = params[i];
        if (this.structs.has(p.name) || this.enums.has(p.name) || this.genericStructs.has(p.name)) this.add(p.line, p.column, p.length, p.file, p.name + " is already a type, so it can't name a generic's type too.", "Use a different name, like T.");
        for (let j = 0; j < i; j++) if (params[j].name === p.name) this.add(p.line, p.column, p.length, p.file, "There's already a type called " + p.name + " here.", "");
      }
    }

    checkTypeExists(t, spot) {
      let named = t;
      while (named.isArray) named = named.elem;
      if (named.isFunction) {
        for (const a of named.args) this.checkTypeExists(a, spot);
        if (named.ret !== this.ty.NOTHING) this.checkTypeExists(named.ret, spot);
        return;
      }
      if (named.isGeneric) {
        this.makeGenericStruct(named, spot);
        return;
      }
      if (this.isKnown(t)) return;
      if (this.genericStructs.has(named.name)) {
        this.add(spot.line, spot.column, spot.length, spot.file, named.name + " needs its types, like " + named.name + "<int>.", "");
        return;
      }
      const options = [...this.structs.keys()].sort(byBytes).concat([...this.enums.keys()].sort(byBytes), [...this.genericStructs.keys()].sort(byBytes));
      this.add(spot.line, spot.column, spot.length, spot.file, "There's no type called " + named.name + ".", didYouMean(closest(named.name, options), ""));
    }

    checkStructIsntEndless(structType, name, decl) {
      const toVisit = [structType];
      const visited = new Set();
      while (toVisit.length > 0) {
        const t = toVisit.pop();
        if (!t.isStruct || t.isData || visited.has(t)) continue;
        visited.add(t);
        for (const field of t.fields) {
          if (field.type === structType) {
            this.add(decl.line, decl.column, decl.length, decl.file, name + " can't contain itself, since each one would need another one inside it, forever.", "An array is fine, because it can be empty: [" + name + "]");
            return;
          }
          toVisit.push(field.type);
        }
      }
    }

    checkMain() {
      if (!this.functions.has("main") && this.genericFunctions.has("main")) return;
      if (!this.functions.has("main")) {
        const mine = [...this.functions.keys()].filter((n) => this.functions.get(n).file === 0 && !n.includes("<") && !n.includes(".")).sort(byBytes);
        const close = closest("main", mine);
        if (close !== "") {
          const fn = this.functions.get(close);
          this.add(fn.line, fn.column, fn.length, fn.file, "This program has no main function, so it has nowhere to start.", "This function is called " + close + ". Did you mean main?");
          return;
        }
        this.add(1, 0, 1, -1, "This program has no main function, so it has nowhere to start.", "Add one:\n    func main()\n        print(42)\n    end");
        return;
      }
      const fn = this.functions.get("main");
      if (fn.inputs.length > 0) this.add(fn.line, fn.column, fn.length, fn.file, "main can't have any inputs.", "");
      if (fn.ret.k !== "nothing") this.add(fn.line, fn.column, fn.length, fn.file, "main can't return a value.", "");
    }

    // --- Constants ---

    checkConstant(decl) {
      const state = this.constantState.get(decl.name);
      if (state !== undefined) {
        if (state === 1) {
          this.add(decl.line, decl.column, decl.length, decl.file, decl.name + " is worked out from itself.", "A constant can use other constants, but not in a circle.");
          this.constantState.set(decl.name, 3);
          return false;
        }
        return state === 2;
      }
      this.constantState.set(decl.name, 1);
      const before = this.errors.count();
      const savedScopes = this.scopes;
      this.scopes = [new Map()];
      const t = this.checkExpression(decl.value);
      this.scopes = savedScopes;
      if (this.constantState.get(decl.name) === 3) return false;
      if (this.errors.count() !== before || t === this.ty.UNKNOWN) {
        this.constantState.set(decl.name, 3);
        return false;
      }
      if (!this.isConstantValue(decl.value)) {
        this.addAt(decl.value, "A constant needs a value that's known before the program runs.", "Use numbers, text, true or false, other constants, and operators like + and *.");
        this.constantState.set(decl.name, 3);
        return false;
      }
      this.constantState.set(decl.name, 2);
      return true;
    }
    isConstantValue(e) {
      if (["num", "float", "str", "bool", "enumv"].includes(e.k)) return true;
      if (e.k === "neg" || e.k === "not") return this.isConstantValue(e.left);
      if (e.k === "bin") return this.isConstantValue(e.left) && this.isConstantValue(e.right);
      return false;
    }
    // A fresh copy of a checked constant's value, with errors pointing at the place it's used
    copyConstant(e, spot) {
      const copy = Object.assign({}, e, { line: spot.line, column: spot.column, length: spot.length, file: spot.file });
      if (e.left) copy.left = this.copyConstant(e.left, spot);
      if (e.right) copy.right = this.copyConstant(e.right, spot);
      return copy;
    }

    // --- Variables outside functions ---

    makeSetup() {
      if (this.program.globals.length === 0) return;
      // Each file's come after those of the files it uses, and stay in order within a file
      const ranks = new Map(this.program.setupOrder.map((file, i) => [file, i]));
      const rank = (s) => (ranks.has(s.file) ? ranks.get(s.file) : 0);
      const globals = (this.program.globals = this.program.globals.map((s, i) => [s, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map((x) => x[0]));
      globals.forEach((s, i) => {
        if (this.claimName(s.name, s.nameSpot, "variable")) this.globalOrder.set(s.name, i);
      });
      const first = globals[0];
      this.setup = { name: SETUP_NAME, shown: "setting up the variables outside functions", line: first.line, column: first.column, length: first.length, file: first.file, inputs: [], ret: { k: "nothing" }, body: globals, typeParams: [], dll: "" };
      this.functionList.unshift(this.setup);
    }
    checkSetup(setup) {
      this.current = setup;
      setup.retType = this.ty.NOTHING;
      this.loopsOpen = 0;
      this.scopes = [new Map()];
      this.quiet = false;
      setup.body.forEach((s, i) => {
        this.user = SETUP_NAME + i;
        this.settingUp = i;
        let wanted = this.ty.NOTHING;
        if (s.declared) {
          s.declaredType = this.resolve(s.declared);
          this.checkTypeExists(s.declaredType, s.nameSpot);
          wanted = s.declaredType;
        }
        this.nameFunction(s.value, s.name);
        let t = this.checkWanting(s.value, wanted);
        if (t === this.ty.NOTHING) {
          this.addAt(s.value, "This doesn't give back a value, so it can't go in a variable.", "");
          t = this.ty.UNKNOWN;
        }
        if (s.declared) {
          if (t !== this.ty.UNKNOWN && t !== s.declaredType) this.addAt(s.value, s.name + " is declared as " + this.withArticle(s.declaredType) + ", but this value is " + this.withArticle(t) + ".", convertHint(this.ty, s.declaredType, t));
          t = s.declaredType;
        }
        if (this.globalOrder.get(s.name) !== i) return;
        const v = { name: s.name, type: t, js: "G_" + s.name, global: true, index: i, readOnly: false, used: true, warn: false, spot: s.nameSpot, capture: -1 };
        s.variable = v;
        this.globalVars.set(s.name, v);
        this.globalList.push(v);
      });
      this.settingUp = -1;
      this.user = "";
    }
    noteCall(name) {
      if (this.user === "") return;
      if (!this.callsBy.has(this.user)) this.callsBy.set(this.user, []);
      this.callsBy.get(this.user).push(name);
    }
    noteGlobalRead(v) {
      if (this.user === "" || !v.global) return;
      if (!this.readsBy.has(this.user)) this.readsBy.set(this.user, []);
      this.readsBy.get(this.user).push(v.index);
    }
    checkSetupOrder(setup) {
      setup.body.forEach((s, i) => {
        const toVisit = (this.callsBy.get(SETUP_NAME + i) || []).slice().reverse();
        const seen = new Set();
        while (toVisit.length > 0) {
          const name = toVisit.pop();
          if (seen.has(name)) continue;
          seen.add(name);
          for (const read of this.readsBy.get(name) || []) {
            if (read < i) continue;
            const later = setup.body[read].name;
            this.addAt(s.value, name + " uses " + later + ", which isn't set up yet when this runs.", "Variables outside functions are set up in order, top to bottom, so move " + later + " above " + s.name + ".");
            return;
          }
          const calls = this.callsBy.get(name) || [];
          for (let k = calls.length - 1; k >= 0; k--) toVisit.push(calls[k]);
        }
      });
    }

    // --- Functions ---

    checkFunction(fn) {
      if (fn.dll) return this.checkExtern(fn);
      this.current = fn;
      this.user = fn.name;
      const before = this.errors.count();
      this.loopsOpen = 0;
      this.scopes = [new Map()];
      this.typeMap = fn.typeMap || null;
      this.quiet = false;
      if (this.copyOf.has(fn.name)) {
        const pattern = this.copyOf.get(fn.name);
        if (this.warnedPatterns.has(pattern)) this.quiet = true;
        else this.warnedPatterns.add(pattern);
      }
      if (fn.owner) {
        const owner = this.resolve(fn.owner);
        fn.ownerType = owner;
        if (!owner.isStruct) {
          const s = fn.ownerSpot;
          if (this.genericStructs.has(owner.name)) this.add(s.line, s.column, s.length, fn.file, owner.name + " has types, so its methods need them too.", "Like this: func " + owner.name + "<T>." + fn.methodName + "()");
          else this.add(s.line, s.column, s.length, fn.file, "There's no struct called " + owner.name + ", so it can't have this method.", "");
          this.typeMap = null;
          return;
        }
      }
      fn.retType = this.resolve(fn.ret);
      this.checkTypeExists(fn.retType, fn);
      fn.params = [];
      fn.inputs.forEach((input, i) => {
        const t = this.resolve(input.type);
        this.checkTypeExists(t, input);
        const scope = this.scopes[this.scopes.length - 1];
        const v = { name: input.name, type: t, js: this.jsName(input.name), readOnly: !!fn.owner && i === 0, used: false, warn: false, spot: input, capture: -1 };
        fn.params.push(v);
        if (scope.has(input.name)) this.add(input.line, input.column, input.length, fn.file, "There's already an input called " + input.name + ".", "");
        else scope.set(input.name, v);
      });
      this.checkStatements(fn.body);
      this.warnUnused();
      if (fn.retType !== this.ty.NOTHING && !this.alwaysReturns(fn.body)) this.add(fn.line, fn.column, fn.length, fn.file, fn.name + " must return " + this.withArticle(fn.retType) + " on every path, but it can reach its end without one.", "Add a return before its end. A while doesn't count, and an if needs an else that returns too.");
      if (this.copyOf.has(fn.name) && this.errors.count() > before) this.pointAtUse(fn.name);
      this.typeMap = null;
    }
    pointAtUse(name) {
      let at = name;
      for (let steps = 0; steps < MOST_GENERIC_COPIES; steps++) {
        const made = this.madeFrom.get(at);
        if (!made) return;
        if (!this.functions.has(made.by) || !this.copyOf.has(made.by)) {
          if (this.pointedAt.has(at)) return;
          this.pointedAt.add(at);
          this.add(made.line, made.column, made.length, made.file, at + " doesn't work with these types, because of the mistake above.", "");
          return;
        }
        at = made.by;
      }
    }

    declare(name, v) {
      this.scopes[this.scopes.length - 1].set(name, v);
    }
    checkBlock(block) {
      this.scopes.push(new Map());
      this.checkStatements(block);
      this.warnUnused();
      this.scopes.pop();
    }
    checkStatements(block) {
      let warned = false;
      for (let i = 0; i < block.length; i++) {
        this.checkStatement(block[i]);
        if (!warned && i + 1 < block.length && this.alwaysLeaves(block[i])) {
          const next = block[i + 1];
          if (!this.quiet) this.errors.warn(next.line, next.column, next.length, next.file, "This code can never run, because the code above it always leaves first.", "");
          warned = true;
        }
      }
    }
    warnUnused() {
      if (this.quiet) return;
      const scope = this.scopes[this.scopes.length - 1];
      for (const name of [...scope.keys()].sort(byBytes)) {
        const v = scope.get(name);
        if (v.warn && !v.used) this.errors.warn(v.spot.line, v.spot.column, v.spot.length, v.spot.file, name + " is never used.", "Use it, or remove it.");
      }
    }
    alwaysReturns(block) {
      return block.some((s) => this.statementAlwaysReturns(s));
    }
    statementAlwaysReturns(s) {
      if (s.k === "return") return true;
      if (s.k === "if" && s.other && this.alwaysReturns(s.body) && this.alwaysReturns(s.other) && s.elifs.every((p) => this.alwaysReturns(p.body))) return true;
      if (s.k === "try" && this.alwaysReturns(s.body) && this.alwaysReturns(s.other)) return true;
      if (s.k === "match" && s.coversAll && (!s.other || this.alwaysReturns(s.other)) && s.cases.every((p) => this.alwaysReturns(p.body))) return true;
      return false;
    }
    alwaysLeaves(s) {
      return s.k === "break" || s.k === "continue" || this.statementAlwaysReturns(s);
    }

    // --- Statements ---

    checkStatement(s) {
      switch (s.k) {
        case "var": return this.checkVar(s);
        case "assign": return this.checkAssign(s);
        case "if":
          this.checkCondition(s.cond, "if");
          this.checkBlock(s.body);
          for (const part of s.elifs) {
            this.checkCondition(part.cond, "elif");
            this.checkBlock(part.body);
          }
          if (s.other) this.checkBlock(s.other);
          return;
        case "while":
          this.checkCondition(s.cond, "while");
          this.loopsOpen++;
          this.checkBlock(s.body);
          this.loopsOpen--;
          return;
        case "for": return this.checkFor(s);
        case "match": return this.checkMatch(s);
        case "try": return this.checkTry(s);
        case "break":
        case "continue":
          if (this.loopsOpen === 0) this.add(s.line, s.column, s.length, s.file, s.k + " can only go inside a loop.", "");
          return;
        case "return": return this.checkReturn(s);
        case "call":
          this.checkExpression(s.value);
          return;
        case "print": {
          const t = this.checkExpression(s.value);
          if (t === this.ty.NOTHING) this.addAt(s.value, "This doesn't give back a value, so there's nothing to print.", "");
        }
      }
    }
    checkVar(s) {
      let wanted = this.ty.NOTHING;
      if (s.declared) {
        s.declaredType = this.resolve(s.declared);
        this.checkTypeExists(s.declaredType, s.nameSpot);
        wanted = s.declaredType;
      }
      this.nameFunction(s.value, s.name);
      let t = this.checkWanting(s.value, wanted);
      if (t === this.ty.NOTHING) {
        this.addAt(s.value, "This doesn't give back a value, so it can't go in a variable.", "");
        t = this.ty.UNKNOWN;
      }
      if (s.declared) {
        if (t !== this.ty.UNKNOWN && t !== s.declaredType) this.addAt(s.value, s.name + " is declared as " + this.withArticle(s.declaredType) + ", but this value is " + this.withArticle(t) + ".", convertHint(this.ty, s.declaredType, t));
        t = s.declaredType;
      }
      const v = { name: s.name, type: t, js: this.jsName(s.name), readOnly: false, used: false, warn: true, spot: s.nameSpot, capture: -1 };
      s.variable = v;
      const n = s.nameSpot;
      if (this.constants.has(s.name)) {
        this.add(n.line, n.column, n.length, n.file, s.name + " is already a constant, so a variable can't use that name.", "Pick a different name.");
        return;
      }
      const scope = this.scopes[this.scopes.length - 1];
      if (scope.has(s.name)) {
        this.add(n.line, n.column, n.length, n.file, "There's already a variable called " + s.name + " in this block.", "Use " + s.name + " = ... to change it, or pick a different name.");
        s.variable = scope.get(s.name);
        return;
      }
      this.declare(s.name, v);
    }
    checkTry(s) {
      this.checkBlock(s.body);
      this.scopes.push(new Map());
      if (s.name !== "") {
        const v = { name: s.name, type: this.ty.STRING, js: this.jsName(s.name), readOnly: false, used: false, warn: true, spot: s.nameSpot, capture: -1 };
        s.variable = v;
        if (this.constants.has(s.name)) this.add(s.nameSpot.line, s.nameSpot.column, s.nameSpot.length, s.file, s.name + " is already a constant, so a catch can't use that name.", "Pick a different name.");
        else this.declare(s.name, v);
      }
      this.checkStatements(s.other);
      this.warnUnused();
      this.scopes.pop();
    }
    fixedValueText(e) {
      if (e.k === "num") return numberText(e.value);
      if (e.k === "str") return "\"" + e.value;
      if (e.k === "enumv") return e.type.name + "." + e.type.members[e.member];
      if (e.k === "neg" && e.left.k === "num") return "-" + numberText(e.left.value);
      return "";
    }
    checkMatch(s) {
      const t = this.checkExpression(s.value);
      const isData = t.isData;
      const isEnum = t.isEnum || isData;
      if (t === this.ty.NOTHING) this.addAt(s.value, "This doesn't give back a value, so it can't be matched.", "");
      else if (t !== this.ty.UNKNOWN && !isEnum && t !== this.ty.INT && t !== this.ty.STRING) this.addAt(s.value, "match works on enums, ints and strings, but this is " + this.withArticle(t) + ".", "");
      s.matchType = t;
      s.kept = { name: "(match)", type: t, js: this.jsName("match"), readOnly: true, used: true, warn: false, capture: -1 };
      const seen = new Map();
      for (const part of s.cases) {
        if (isData) {
          this.checkDataCase(s, part, t, seen);
          continue;
        }
        const caseType = this.checkExpression(part.value);
        const key = this.fixedValueText(part.value);
        if (key === "") {
          if (caseType !== this.ty.UNKNOWN) this.addAt(part.value, "A case needs a fixed value, like 1, \"a\" or Mood.CALM.", "Use if and elif to compare with anything else.");
        } else if (seen.has(key)) this.addAt(part.value, "This case is already covered on line " + seen.get(key) + ".", "");
        else seen.set(key, part.value.line);
        if (caseType !== this.ty.UNKNOWN && t !== this.ty.UNKNOWN && caseType !== t) this.addAt(part.value, "This match is on " + this.withArticle(t) + ", but this case is " + this.withArticle(caseType) + ".", "");
        this.checkBlock(part.body);
      }
      if (s.other) this.checkBlock(s.other);
      s.coversAll = !!s.other;
      if (!isEnum || s.other) return;
      s.coversAll = true;
      for (const member of t.members) {
        if (!seen.has(t.name + "." + member)) this.add(s.line, s.column, s.length, s.file, "This match doesn't cover " + t.name + "." + member + ".", "Add a case for it, or an else.");
      }
    }
    dataEnumNamed(e) {
      if (e.k !== "name" || this.findVariable(e.name) || !this.enums.has(e.name)) return null;
      const t = this.enums.get(e.name).type;
      return t && t.isData ? t : null;
    }
    dataMember(t, name, spot) {
      const i = t.members.indexOf(name);
      if (i < 0) this.addAt(spot, t.name + " has no member called " + name + ".", didYouMean(closest(name, t.members), ""));
      return i;
    }
    checkDataCase(s, part, t, seen) {
      const value = part.value;
      let named = null;
      if ((value.k === "mcall" || value.k === "field") && value.left) named = this.dataEnumNamed(value.left);
      if (!named) {
        this.checkExpression(value);
        const example = t.carried[0].length > 0 ? "(...)" : "";
        this.addAt(value, "A case here needs one of " + t.name + "'s members, like case " + t.name + "." + t.members[0] + example + ".", "");
        this.checkBlock(part.body);
        return;
      }
      if (named !== t) {
        this.addAt(value, "This match is on " + this.withArticle(t) + ", but this case is " + this.withArticle(named) + ".", "");
        this.checkBlock(part.body);
        return;
      }
      const member = this.dataMember(t, value.name, value);
      if (member < 0) {
        this.checkBlock(part.body);
        return;
      }
      const full = t.name + "." + value.name;
      if (seen.has(full)) this.addAt(value, "This case is already covered on line " + seen.get(full) + ".", "");
      else seen.set(full, value.line);
      const carried = t.carried[member];
      part.member = member;
      part.binds = [];
      this.scopes.push(new Map());
      if (value.k === "mcall") {
        if (carried.length === 0) this.addAt(value, full + " carries nothing, so its case doesn't take ( ).", "Write it as case " + full);
        else {
          if (value.args.length !== carried.length) this.addAt(value, full + " carries " + valueWords(carried.length, " value", " values") + " (" + this.carriedWords(t, value.name) + "), so its case needs " + valueWords(carried.length, " name", " names") + ", but this has " + value.args.length + ".", "Use _ for one you don't need.");
          for (const input of value.args) {
            if (input.k !== "name") {
              const words = this.carriedWords(t, value.name);
              this.addAt(input, "A case can only take names here, for the values " + full + " carries.", "Like this: case " + full + "(" + words.slice(0, words.indexOf(":")) + ")");
            }
          }
          value.args.forEach((input, i) => {
            if (i < carried.length && input.k === "name" && input.name !== "_") {
              const v = { name: input.name, type: carried[i].type, js: this.jsName(input.name), readOnly: false, used: false, warn: true, spot: input, capture: -1 };
              part.binds.push({ index: i, variable: v });
            }
          });
        }
      }
      // The names are declared in the case's own block, like var lines at its top
      this.scopes.push(new Map());
      for (const b of part.binds) {
        const scope = this.scopes[this.scopes.length - 1];
        if (scope.has(b.variable.name)) this.add(b.variable.spot.line, b.variable.spot.column, b.variable.spot.length, b.variable.spot.file, "There's already a variable called " + b.variable.name + " in this block.", "Use " + b.variable.name + " = ... to change it, or pick a different name.");
        else this.declare(b.variable.name, b.variable);
      }
      this.checkStatements(part.body);
      this.warnUnused();
      this.scopes.pop();
      this.scopes.pop();
    }
    checkRangeEnd(e) {
      const t = this.checkExpression(e);
      if (t === this.ty.NOTHING) this.addAt(e, "This doesn't give back a value, so it can't be used here.", "");
      else if (t !== this.ty.INT && t !== this.ty.UNKNOWN) this.addAt(e, "A for loop's start and end must be ints, but this is " + this.withArticle(t) + ".", "");
    }
    checkFor(s) {
      let itemType = this.ty.INT;
      if (s.rangeEnd) {
        this.checkRangeEnd(s.value);
        this.checkRangeEnd(s.rangeEnd);
      } else {
        const t = this.checkExpression(s.value);
        itemType = this.ty.UNKNOWN;
        if (t.isArray) itemType = t.elem;
        else if (t !== this.ty.UNKNOWN) this.addAt(s.value, "A for loop needs an array or a range, but this is " + this.withArticle(t) + ".", "Like this: for i in 0..10");
      }
      this.scopes.push(new Map());
      s.variable = { name: s.name, type: itemType, js: this.jsName(s.name), readOnly: true, used: false, warn: false, spot: s.nameSpot, capture: -1 };
      this.declare(s.name, s.variable);
      this.loopsOpen++;
      this.checkStatements(s.body);
      this.warnUnused();
      this.loopsOpen--;
      this.scopes.pop();
    }
    markUsed(name) {
      for (let i = this.scopes.length - 1; i >= 0; i--) {
        const v = this.scopes[i].get(name);
        if (v) {
          v.used = true;
          return;
        }
      }
    }
    checkAssign(s) {
      if (s.target) return this.checkAssignToTarget(s);
      const found = this.findVariable(s.name);
      const wanted = found ? found.type : this.ty.NOTHING;
      this.nameFunction(s.value, s.name);
      const t = this.checkWanting(s.value, wanted);
      const n = s.nameSpot;
      if (!found && this.constants.has(s.name)) return this.add(n.line, n.column, n.length, n.file, s.name + " is a constant, so it can't be changed.", "");
      if (!found) return this.reportUnknownName(s.name, n, "Use var to make a new variable: var " + s.name + " = ...");
      if (found.capture >= 0) return this.add(n.line, n.column, n.length, n.file, s.name + " comes from outside this function, so it can't be changed here.", "The function has a copy, made when it was. To share a value that changes, keep it in an array or a struct.");
      s.variable = found;
      if (found.global) this.checkPrivate(s.name, n);
      if (s.op) {
        this.markUsed(s.name);
        this.noteGlobalRead(found);
      }
      if (found.readOnly) {
        if (this.current.owner && s.name === "self") return this.add(n.line, n.column, n.length, n.file, "self can't be changed, but its fields can.", "Like this: self.health = 1");
        return this.add(n.line, n.column, n.length, n.file, s.name + " is a for loop's variable, so it can't be changed.", "Copy it into a new variable first.");
      }
      const joinsText = found.type === this.ty.STRING && s.op === "+";
      if (s.op && found.type !== this.ty.UNKNOWN && !isNumber(found.type, this.ty) && !joinsText) {
        return this.add(n.line, n.column, n.length, n.file, "This only works on numbers, but " + s.name + " holds " + this.withArticle(found.type) + ".", found.type === this.ty.STRING ? "Text only takes +=." : "");
      }
      if (s.op === "/" && this.isLiteralZero(s.value)) this.addAt(s.value, "This divides by zero, which has no answer.", "");
      if (t === this.ty.NOTHING) this.addAt(s.value, "This doesn't give back a value, so it can't go in a variable.", "");
      else if (t !== this.ty.UNKNOWN && found.type !== this.ty.UNKNOWN && t !== found.type) this.addAt(s.value, s.name + " holds " + this.withArticle(found.type) + ", but this value is " + this.withArticle(t) + ".", convertHint(this.ty, found.type, t));
    }
    checkAssignToTarget(s) {
      const wanted = this.checkExpression(s.target);
      if (s.target.k === "field") this.nameFunction(s.value, s.target.name);
      const t = this.checkWanting(s.value, wanted);
      const target = s.target;
      if (target.k === "index" && target.left.type === this.ty.STRING) return this.addAt(target, "Strings can't be changed in place.", "Build a new string with + instead.");
      if (target.k === "enumv" || target.k === "data") return this.addAt(target, "Only a variable, a field or an item can be set.", "");
      if (s.op && wanted !== this.ty.UNKNOWN && !isNumber(wanted, this.ty) && !(wanted === this.ty.STRING && s.op === "+")) {
        return this.addAt(target, "This only works on numbers, but this holds " + this.withArticle(wanted) + ".", wanted === this.ty.STRING ? "Text only takes +=." : "");
      }
      if (s.op === "/" && this.isLiteralZero(s.value)) this.addAt(s.value, "This divides by zero, which has no answer.", "");
      if (t === this.ty.NOTHING) this.addAt(s.value, "This doesn't give back a value, so it can't be stored.", "");
      else if (t !== this.ty.UNKNOWN && wanted !== this.ty.UNKNOWN && t !== wanted) this.addAt(s.value, "This holds " + this.withArticle(wanted) + ", but this value is " + this.withArticle(t) + ".", convertHint(this.ty, wanted, t));
    }
    checkCondition(e, word) {
      const t = this.checkExpression(e);
      if (t !== this.ty.BOOL && t !== this.ty.UNKNOWN) {
        this.addAt(e, (word === "while" ? "A " : "An ") + word + " condition must be a bool, but this is " + this.withArticle(t) + ".", t === this.ty.INT ? "Try comparing it, like x != 0." : "");
      }
    }
    checkReturn(s) {
      const wanted = this.current.retType;
      if (!s.value) {
        if (wanted !== this.ty.NOTHING) this.add(s.line, s.column, s.length, s.file, this.current.name + " must return " + this.withArticle(wanted) + " here.", "");
        return;
      }
      const t = this.checkWanting(s.value, wanted);
      if (wanted === this.ty.NOTHING) this.addAt(s.value, this.current.name + " doesn't return a value.", "Add a return type to it, like func " + this.current.name + "(): int");
      else if (t === this.ty.NOTHING) this.addAt(s.value, "This doesn't give back a value, so it can't be returned.", "");
      else if (t !== this.ty.UNKNOWN && t !== wanted) this.addAt(s.value, this.current.name + " returns " + this.withArticle(wanted) + ", but this value is " + this.withArticle(t) + ".", convertHint(this.ty, wanted, t));
    }
    isLiteralZero(e) {
      if (e.k === "neg") return this.isLiteralZero(e.left);
      return e.k === "num" && e.value === 0n;
    }
    isOrderComparison(e) {
      return e.k === "bin" && (e.op === "<" || e.op === ">" || e.op === "<=" || e.op === ">=");
    }

    // --- Expressions ---

    checkWanting(e, wanted) {
      if (e.k !== "array") {
        const got = this.checkExpression(e);
        return this.toInterface(e, got, wanted);
      }
      e.type = this.checkArrayLiteral(e, wanted);
      return e.type;
    }
    checkArrayLiteral(e, wanted) {
      const knows = wanted.isArray;
      if (e.items.length === 0) {
        if (knows) return wanted;
        this.addAt(e, "An empty [ ] needs a type.", "Like this: var items: [int] = []");
        return this.ty.UNKNOWN;
      }
      const wantedItem = knows ? wanted.elem : this.ty.NOTHING;
      let itemType = this.ty.UNKNOWN;
      for (const item of e.items) {
        const t = this.checkWanting(item, itemType === this.ty.UNKNOWN ? wantedItem : itemType);
        if (t === this.ty.NOTHING) this.addAt(item, "This doesn't give back a value, so it can't go in an array.", "");
        else if (itemType === this.ty.UNKNOWN) itemType = t;
        else if (t !== this.ty.UNKNOWN && t !== itemType) this.addAt(item, "All the items in an array share one type, but this is " + this.withArticle(t) + " and the first is " + this.withArticle(itemType) + ".", "");
      }
      if (itemType === this.ty.UNKNOWN) return this.ty.UNKNOWN;
      return this.ty.arrayOf(itemType);
    }
    checkExpression(e) {
      const t = this.workOutType(e);
      e.type = t;
      return t;
    }
    workOutType(e) {
      const ty = this.ty;
      switch (e.k) {
        case "num":
          if (e.value > 9223372036854775807n) {
            this.addAt(e, "This number is too large for 64 bits.", "The largest int is 9223372036854775807.");
            return ty.UNKNOWN;
          }
          return ty.INT;
        case "float": return ty.FLOAT;
        case "bool": return ty.BOOL;
        case "str": return ty.STRING;
        case "fstr":
          for (const part of e.parts) if (this.checkExpression(part) === ty.NOTHING) this.addAt(part, "This doesn't give back a value, so it can't go in an f-string.", "");
          return ty.STRING;
        case "array": return this.checkArrayLiteral(e, ty.NOTHING);
        case "mcall": return this.checkMethodCall(e);
        case "field": return this.checkField(e);
        case "struct": return this.checkStructLiteral(e);
        case "enumv":
        case "data":
        case "fval":
        case "builtin":
        case "toiface":
          return e.type;
        case "cvalue": {
          if (e.checked) return e.type;
          e.checked = true;
          const callee = this.checkExpression(e.left);
          if (callee === ty.UNKNOWN) {
            for (const a of e.args) this.checkExpression(a);
            return ty.UNKNOWN;
          }
          if (!callee.isFunction) {
            for (const a of e.args) this.checkExpression(a);
            this.addAt(e, "This is " + this.withArticle(callee) + ", not a function, so it can't be called.", "");
            return ty.UNKNOWN;
          }
          return this.checkValueCall(e, callee);
        }
        case "lambda": return this.checkLambda(e);
        case "index": return this.checkIndex(e);
        case "len": {
          const t = this.checkExpression(e.left);
          if (t === ty.NOTHING) this.addAt(e.left, "This doesn't give back a value, so it can't be used here.", "");
          else if (t !== ty.STRING && t !== ty.UNKNOWN && !t.isArray) this.addAt(e.left, "len needs a string or an array, but this is " + this.withArticle(t) + ".", "");
          return ty.INT;
        }
        case "convert": {
          const t = this.checkExpression(e.left);
          const target = this.resolve(e.to);
          e.toType = target;
          if (t === ty.NOTHING) this.addAt(e.left, "This doesn't give back a value, so it can't be converted.", "");
          else if (t === target) this.addAt(e.left, "This is already " + this.withArticle(target) + ", so it doesn't need " + target.name + "( ).", "");
          else if (t !== ty.UNKNOWN && target !== ty.STRING && !isNumber(t, ty) && t !== ty.STRING) this.addAt(e.left, target.name + "( ) can't convert " + this.withArticle(t) + ".", "");
          return target;
        }
        case "name": return this.checkName(e);
        case "neg": {
          if (e.left.k === "num" && e.left.value === 9223372036854775808n) {
            e.left.type = ty.INT;
            return ty.INT;
          }
          const t = this.checkExpression(e.left);
          if (t === ty.UNKNOWN) return ty.UNKNOWN;
          if (!isNumber(t, ty)) {
            this.addAt(e.left, "A minus sign needs a number, but this is " + this.withArticle(t) + ".", "");
            return ty.UNKNOWN;
          }
          return t;
        }
        case "not":
          this.checkNeedsBool(e.left, "not");
          return ty.BOOL;
        case "bin": return this.checkBinary(e);
        case "call": return this.checkCall(e);
      }
      return ty.UNKNOWN;
    }
    // Replaces the node e stands for with a new one, keeping the spot, since parents hold e itself
    become(e, more) {
      const spot = { line: e.line, column: e.column, length: e.length, file: e.file, depth: e.depth };
      for (const key of Object.keys(e)) delete e[key];
      Object.assign(e, spot, more);
    }
    findVariable(name) {
      for (let i = this.scopes.length - 1; i >= 0; i--) {
        const v = this.scopes[i].get(name);
        if (v) return v;
      }
      if (this.lambdas.length > 0) {
        const captured = this.captureInto(this.lambdas.length - 1, name);
        if (captured) return captured;
      }
      return this.globalVars.get(name) || null;
    }
    scopesOf(level) {
      return level + 1 === this.lambdas.length ? this.scopes : this.lambdas[level + 1].scopes;
    }
    // Captures name from around the function written in place number level
    captureInto(level, name) {
      const frame = this.lambdas[level];
      let outer = null;
      for (let i = frame.scopes.length - 1; i >= 0 && !outer; i--) outer = frame.scopes[i].get(name) || null;
      if (!outer && level > 0) outer = this.captureInto(level - 1, name);
      if (!outer) return null;
      outer.used = true;
      const captured = { name, type: outer.type, js: this.jsName(name), readOnly: true, used: true, warn: false, spot: outer.spot, capture: frame.captured.length, outer };
      frame.captured.push(captured);
      this.scopesOf(level)[0].set(name, captured);
      return captured;
    }
    checkName(e) {
      const ty = this.ty;
      const found = this.findVariable(e.name);
      if (found) {
        this.markUsed(e.name);
        this.noteGlobalRead(found);
        if (found.global) this.checkPrivate(e.name, e);
        e.variable = found;
        return found.type;
      }
      if (this.settingUp >= 0 && this.globalOrder.has(e.name)) {
        const order = this.globalOrder.get(e.name);
        if (order === this.settingUp) {
          this.addAt(e, e.name + " can't use itself while it's being set up.", "");
          return ty.UNKNOWN;
        }
        if (order > this.settingUp) {
          this.addAt(e, e.name + " isn't set up yet here.", "Variables outside functions are set up in order, top to bottom, so move " + e.name + " above this one.");
          return ty.UNKNOWN;
        }
      }
      if (this.constants.has(e.name)) {
        this.checkPrivate(e.name, e);
        const decl = this.constants.get(e.name);
        if (!this.checkConstant(decl)) return ty.UNKNOWN;
        const copy = this.copyConstant(decl.value, e);
        this.become(e, copy);
        return e.type;
      }
      if (this.enums.has(e.name)) {
        const decl = this.enums.get(e.name);
        this.addAt(e, e.name + " is an enum, so it needs one of its members.", "Like this: " + e.name + "." + (decl.members.length > 0 ? decl.members[0] : "VALUE"));
        return ty.UNKNOWN;
      }
      if (this.functions.has(e.name)) {
        const fn = this.functions.get(e.name);
        if (fn.dll) {
          this.addAt(e, e.name + " is a Windows function, so it can't be used as a value.", "Write a Jamo function that calls it, and use that.");
          return ty.UNKNOWN;
        }
        this.checkPrivate(e.name, e);
        this.noteCall(fn.name);
        this.signatureOf(fn);
        this.become(e, { k: "fval", fn });
        return ty.funcOf(fn.inputs.map((i) => this.resolveWith(i.type, fn)), this.resolveWith(fn.ret, fn));
      }
      if (this.genericFunctions.has(e.name)) {
        this.addAt(e, e.name + " is generic, so it can't be used as a value.", "Write a function for the types you need that calls it, and use that.");
        return ty.UNKNOWN;
      }
      this.reportUnknownName(e.name, e, "");
      return ty.UNKNOWN;
    }
    resolveWith(t, fn) {
      const saved = this.typeMap;
      this.typeMap = fn.typeMap || null;
      const out = this.resolve(t);
      this.typeMap = saved;
      return out;
    }
    signatureOf(fn) {
      if (!fn.signature) fn.signature = { inputs: fn.inputs.map((i) => this.resolveWith(i.type, fn)), ret: this.resolveWith(fn.ret, fn) };
      return fn.signature;
    }
    reportUnknownName(name, spot, fallback) {
      const options = [];
      for (const scope of this.scopes) options.push(...[...scope.keys()].sort(byBytes));
      options.push(...[...this.globalVars.keys()].sort(byBytes));
      this.add(spot.line, spot.column, spot.length, spot.file, "nothing has this name: " + name, didYouMean(closest(name, options), fallback));
    }
    reportUnknownFunction(e) {
      const options = [...this.functions.keys()].filter((n) => !n.includes("<")).concat([...this.genericFunctions.keys()], BUILTIN_FUNCTION_NAMES).sort(byBytes);
      const library = libraryWithFunction(e.name);
      if (library !== "") {
        this.addAt(e, "There's no function called " + e.name + ".", e.name + " is in " + library + '. Add use "' + library + '" at the top of the file.');
        return;
      }
      this.addAt(e, "There's no function called " + e.name + ".", didYouMean(closest(e.name, options) || otherLanguageName(e.name), ""));
    }
    checkEnumValue(e, decl) {
      const t = decl.type;
      const found = decl.members.indexOf(e.name);
      if (found < 0) {
        this.addAt(e, decl.name + " has no member called " + e.name + ".", didYouMean(closest(e.name, decl.members), ""));
        return this.ty.UNKNOWN;
      }
      if (t.isData) {
        const full = t.name + "." + e.name;
        const count = t.carried[found].length;
        if (count > 0) {
          this.addAt(e, full + " carries " + (count === 1 ? "a value" : "values") + " (" + this.carriedWords(t, e.name) + "), so it needs " + (count === 1 ? "it" : "them") + " in ( ).", "Like this: " + full + "(...)");
          return this.ty.UNKNOWN;
        }
        this.become(e, { k: "data", member: found, args: [], type: t });
        return t;
      }
      this.become(e, { k: "enumv", member: found, type: t });
      return t;
    }
    checkField(e) {
      const left = e.left;
      if (left.k === "name" && !this.findVariable(left.name) && this.enums.has(left.name)) return this.checkEnumValue(e, this.enums.get(left.name));
      const t = this.checkExpression(left);
      if (t === this.ty.UNKNOWN) return this.ty.UNKNOWN;
      if (!t.isStruct) {
        this.addAt(left, "Only structs have fields, but this is " + this.withArticle(t) + ".", "");
        return this.ty.UNKNOWN;
      }
      if (t.isData) {
        this.addAt(e, t.name + " is an enum, so it has no fields.", "Use match to get what it carries: case " + t.name + "." + t.members[0] + "(...)");
        return this.ty.UNKNOWN;
      }
      const field = t.fields.find((f) => f.name === e.name);
      if (!field) {
        this.reportUnknownField(t, e.name, e);
        return this.ty.UNKNOWN;
      }
      return field.type;
    }
    reportUnknownField(t, name, spot) {
      this.add(spot.line, spot.column, spot.length, spot.file, t.name + " has no field called " + name + ".", didYouMean(closest(name, t.fields.map((f) => f.name)), fieldListWords(t.name, t.fields.map((f) => f.name))));
    }
    checkInputs(e, inputs, given) {
      for (let i = 0; i < given.length; i++) {
        if (given[i] === this.ty.NOTHING) this.addAt(e.args[i], "This doesn't give back a value, so it can't be an input.", "");
        else if (given[i] !== this.ty.UNKNOWN && given[i] !== inputs[i].type) this.addAt(e.args[i], "The input " + inputs[i].name + " must be " + this.withArticle(inputs[i].type) + ", but this is " + this.withArticle(given[i]) + ".", "");
      }
    }
    checkStructMethod(e, t) {
      const prefix = t.name + ".";
      if (!this.functions.has(prefix + e.name) && t.isGeneric && this.genericMethods.has(t.base + "." + e.name)) {
        const made = this.makeGenericCopy(this.genericMethods.get(t.base + "." + e.name), t.args, prefix + e.name, e);
        if (!made) {
          for (const a of e.args) this.checkExpression(a);
          return this.ty.UNKNOWN;
        }
      }
      if (!this.functions.has(prefix + e.name) && t.isStruct && !t.isData) {
        const field = t.fields.find((f) => f.name === e.name && f.type.isFunction);
        if (field) {
          const left = { k: "field", name: e.name, left: e.left, line: e.line, column: e.column, length: e.length, file: e.file, depth: e.left.depth + 1, type: field.type };
          const args = e.args;
          this.become(e, { k: "cvalue", left, args, name: e.name, checked: true, viaField: true });
          return this.checkValueCall(e, field.type);
        }
      }
      if (!this.functions.has(prefix + e.name)) {
        for (const a of e.args) this.checkExpression(a);
        const options = [...this.functions.keys()].sort(byBytes).filter((n) => n.startsWith(prefix)).map((n) => n.slice(prefix.length));
        if (t.isGeneric) for (const n of [...this.genericMethods.keys()].sort(byBytes)) if (n.startsWith(t.base + ".")) options.push(n.slice(t.base.length + 1));
        options.sort(byBytes);
        this.addAt(e, t.name + " has no function called " + e.name + ".", didYouMean(closest(e.name, options), ""));
        return this.ty.UNKNOWN;
      }
      const fn = this.functions.get(prefix + e.name);
      this.checkPrivate(fn.name, e);
      const sig = this.signatureOf(fn);
      this.noteCall(fn.name);
      e.fn = fn;
      const wanted = fn.inputs.length - 1;
      if (e.args.length !== wanted) {
        for (const a of e.args) this.checkExpression(a);
        this.addAt(e, e.name + " takes " + countWords(wanted) + ", but this gives it " + e.args.length + ".", "");
        return sig.ret;
      }
      const inputs = fn.inputs.slice(1).map((input, i) => ({ name: input.name, type: sig.inputs[i + 1] }));
      const given = e.args.map((a, i) => this.checkWanting(a, inputs[i].type));
      this.checkInputs(e, inputs, given);
      return sig.ret;
    }
    checkStructLiteral(e) {
      if (this.genericStructs.has(e.name)) {
        if (e.typeArgs.length === 0) {
          for (const f of e.fields) this.checkExpression(f.value);
          this.addAt(e, e.name + " needs its types, like " + e.name + "<int>{...}.", "");
          return this.ty.UNKNOWN;
        }
        const t = this.ty.generic(e.name, e.typeArgs.map((a) => this.resolve(a)));
        this.checkTypeExists(t, e);
        if (!t.isStruct) {
          for (const f of e.fields) this.checkExpression(f.value);
          return this.ty.UNKNOWN;
        }
        return this.checkStructFields(e, t);
      }
      if (this.structs.has(e.name) && e.typeArgs.length > 0) {
        for (const f of e.fields) this.checkExpression(f.value);
        this.addAt(e, e.name + " has no types, so it can't be given any.", "");
        return this.ty.UNKNOWN;
      }
      if (!this.structs.has(e.name) || this.interfaces.has(e.name)) {
        for (const f of e.fields) this.checkExpression(f.value);
        const options = [...this.structs.keys()].concat([...this.genericStructs.keys()]).sort(byBytes);
        this.addAt(e, "There's no struct called " + e.name + ".", didYouMean(closest(e.name, options), ""));
        return this.ty.UNKNOWN;
      }
      return this.checkStructFields(e, this.structs.get(e.name).type);
    }
    checkStructFields(e, t) {
      const given = t.fields.map(() => false);
      e.structType = t;
      for (const f of e.fields) {
        const number = t.fields.findIndex((x) => x.name === f.name);
        f.number = number;
        if (number < 0) {
          this.checkExpression(f.value);
          this.reportUnknownField(t, f.name, f);
          continue;
        }
        const field = t.fields[number];
        if (given[number]) this.add(f.line, f.column, f.length, e.file, "This sets " + field.name + " twice.", "");
        given[number] = true;
        this.nameFunction(f.value, field.name);
        const value = this.checkWanting(f.value, field.type);
        if (value === this.ty.NOTHING) this.addAt(f.value, "This doesn't give back a value, so it can't go in a field.", "");
        else if (value !== this.ty.UNKNOWN && value !== field.type) this.addAt(f.value, "The field " + field.name + " must be " + this.withArticle(field.type) + ", but this is " + this.withArticle(value) + ".", "");
      }
      t.fields.forEach((field, i) => {
        if (!given[i]) this.addAt(e, e.name + (e.typeArgs && e.typeArgs.length ? "" : "") + " needs every field, but this leaves out " + field.name + ".", "");
      });
      return t;
    }
    checkIndex(e) {
      const t = this.checkExpression(e.left);
      const index = this.checkExpression(e.right);
      if (index !== this.ty.INT && index !== this.ty.UNKNOWN) this.addAt(e.right, "An index must be an int, but this is " + this.withArticle(index) + ".", "");
      if (t.isArray) return t.elem;
      if (t !== this.ty.STRING && t !== this.ty.UNKNOWN) {
        this.addAt(e.left, "Only strings and arrays can use [ ], but this is " + this.withArticle(t) + ".", "");
        return this.ty.UNKNOWN;
      }
      return t;
    }
    checkDataValue(e, t) {
      const member = this.dataMember(t, e.name, e);
      if (member < 0) {
        for (const a of e.args) this.checkExpression(a);
        return this.ty.UNKNOWN;
      }
      const full = t.name + "." + e.name;
      const carried = t.carried[member];
      if (carried.length === 0) {
        for (const a of e.args) this.checkExpression(a);
        this.addAt(e, full + " carries nothing, so it doesn't take ( ).", "Write it as " + full);
        return this.ty.UNKNOWN;
      }
      if (e.args.length !== carried.length) {
        for (const a of e.args) this.checkExpression(a);
        this.addAt(e, full + " carries " + valueWords(carried.length, " value", " values") + " (" + this.carriedWords(t, e.name) + "), but this gives it " + e.args.length + ".", "");
        return this.ty.UNKNOWN;
      }
      carried.forEach((field, i) => {
        this.nameFunction(e.args[i], field.name);
        const value = this.checkWanting(e.args[i], field.type);
        if (value === this.ty.NOTHING) this.addAt(e.args[i], "This doesn't give back a value, so " + full + " can't carry it.", "");
        else if (value !== this.ty.UNKNOWN && value !== field.type) this.addAt(e.args[i], full + "'s " + field.name + " must be " + this.withArticle(field.type) + ", but this is " + this.withArticle(value) + ".", "");
      });
      const args = e.args;
      this.become(e, { k: "data", member, args, type: t });
      return t;
    }
    checkMethodCall(e) {
      const data = this.dataEnumNamed(e.left);
      if (data) return this.checkDataValue(e, data);
      const t = this.checkExpression(e.left);
      if (t === this.ty.UNKNOWN) {
        for (const a of e.args) this.checkExpression(a);
        return this.ty.UNKNOWN;
      }
      if (t.isStruct) return this.checkStructMethod(e, t);
      if (!t.isArray) {
        this.addAt(e, t.name + " has no function called " + e.name + ".", "");
        for (const a of e.args) this.checkExpression(a);
        return this.ty.UNKNOWN;
      }
      e.arrayOp = e.name;
      if (e.name === "pop") {
        if (e.args.length > 0) this.addAt(e, "pop takes no inputs.", "");
        return t.elem;
      }
      if (e.name !== "add") {
        this.addAt(e, "Arrays have no function called " + e.name + ".", "They have add and pop.");
        return this.ty.UNKNOWN;
      }
      if (e.args.length !== 1) {
        this.addAt(e, "add takes 1 input, but this gives it " + e.args.length + ".", "");
        return this.ty.NOTHING;
      }
      const given = this.checkWanting(e.args[0], t.elem);
      if (given === this.ty.NOTHING) this.addAt(e.args[0], "This doesn't give back a value, so it can't be an input.", "");
      else if (given !== this.ty.UNKNOWN && given !== t.elem) this.addAt(e.args[0], "This array holds " + this.withArticle(t.elem) + ", but this is " + this.withArticle(given) + ".", "");
      return this.ty.NOTHING;
    }
    checkNeedsBool(e, word) {
      const t = this.checkExpression(e);
      if (t === this.ty.NOTHING) this.addAt(e, "This doesn't give back a value, so it can't be used here.", "");
      else if (t !== this.ty.BOOL && t !== this.ty.UNKNOWN) this.addAt(e, word + " needs a bool, but this is " + this.withArticle(t) + ".", t === this.ty.INT ? "Try comparing it, like x != 0." : "");
    }
    checkBinary(e) {
      const ty = this.ty;
      if (e.op === "and" || e.op === "or") {
        this.checkNeedsBool(e.left, e.op);
        this.checkNeedsBool(e.right, e.op);
        return ty.BOOL;
      }
      const left = this.checkExpression(e.left);
      const right = this.checkExpression(e.right);
      if ((e.op === "/" || e.op === "%") && this.isLiteralZero(e.right)) this.addAt(e.right, "This divides by zero, which has no answer.", "");
      if (left === ty.NOTHING || right === ty.NOTHING) {
        this.addAt(left === ty.NOTHING ? e.left : e.right, "This doesn't give back a value, so it can't be used here.", "");
        return ty.UNKNOWN;
      }
      const isEquality = e.op === "==" || e.op === "!=";
      const isComparison = isEquality || this.isOrderComparison(e);
      const joins = e.op === "+" && (left === ty.STRING || right === ty.STRING);
      const answer = isComparison ? ty.BOOL : joins ? ty.STRING : left === ty.FLOAT || right === ty.FLOAT ? ty.FLOAT : ty.INT;
      if (left === ty.UNKNOWN || right === ty.UNKNOWN) return answer;
      if (isEquality) {
        if (left === right && left.isArray) this.addAt(e, "Arrays can't be compared with == or !=.", "Compare their items in a loop.");
        if (left === right && left.isData) this.addAt(e, left.name + " values can't be compared with == or !=, since their members carry values.", "Use match to see which member it is.");
        else if (left === right && left.isStruct) this.addAt(e, "Structs can't be compared with == or !=.", "Compare their fields.");
        if (left === right && left.isFunction) this.addAt(e, "Function values can't be compared with == or !=.", "");
        if (left !== right) this.addAt(e, "== and != need both sides to be the same type, but this compares " + left.name + " and " + right.name + ".", isNumber(left, ty) && isNumber(right, ty) ? MATCH_NUMBERS : "");
        return ty.BOOL;
      }
      if (joins) {
        const leftWrong = left !== ty.STRING;
        if (leftWrong || right !== ty.STRING) this.addAt(leftWrong ? e.left : e.right, "+ can only join a string to another string, but this is " + this.withArticle(leftWrong ? left : right) + ".", "Use string(x) to convert it.");
        return ty.STRING;
      }
      if (this.isOrderComparison(e) && this.isOrderComparison(e.left)) {
        this.addAt(e, "This can't compare in a chain, because the first comparison gives a bool.", "Compare one pair at a time, in separate steps.");
        return ty.BOOL;
      }
      if (isNumber(left, ty) && isNumber(right, ty) && left !== right) this.addAt(e, "This mixes an int and a float, which Jamo doesn't do by itself.", MATCH_NUMBERS);
      if (!isNumber(left, ty)) this.addAt(e.left, "This operator needs a number here, but this is " + this.withArticle(left) + ".", "");
      if (!isNumber(right, ty)) this.addAt(e.right, "This operator needs a number here, but this is " + this.withArticle(right) + ".", "");
      return answer;
    }
    checkCall(e) {
      const ty = this.ty;
      const variable = this.findVariable(e.name);
      if (variable && variable.type.isFunction && e.typeArgs.length === 0) {
        const callee = { k: "name", name: e.name, line: e.line, column: e.column, length: e.length, file: e.file, depth: 1, type: null };
        this.checkExpression(callee);
        const args = e.args;
        const name = e.name;
        this.become(e, { k: "cvalue", left: callee, args, name, checked: true });
        return this.checkValueCall(e, variable.type);
      }
      if (e.name === "callback" && !variable) return this.checkCallback(e);
      if (!variable && this.genericFunctions.has(e.name)) {
        this.checkPrivate(e.name, e);
        return this.checkGenericCall(e, this.genericFunctions.get(e.name));
      }
      if (e.typeArgs.length > 0 && !variable) {
        for (const a of e.args) this.checkExpression(a);
        if (this.functions.has(e.name) || BUILTINS.has(e.name)) this.addAt(e, e.name + " has no types, so it can't be given any.", "");
        else this.reportUnknownFunction(e);
        return ty.UNKNOWN;
      }
      const named = this.functions.get(e.name);
      const sig = named ? this.signatureOf(named) : null;
      const given = e.args.map((a, i) => this.checkWanting(a, sig && i < sig.inputs.length ? sig.inputs[i] : ty.NOTHING));
      if (variable) {
        const hint = e.typeArgs.length > 0 ? "A < with a > and ( after it reads as types, like first<int>(...). To compare, take away the ( ) after the >." : "";
        this.addAt(e, variable.type.isFunction ? e.name + " holds a function, which can't be given types." : e.name + " is " + this.withArticle(variable.type) + ", not a function, so it can't be called.", hint);
        return ty.UNKNOWN;
      }
      if (e.name === "hash_of") {
        e.builtin = "hash_of";
        if (given.length !== 1) this.addAt(e, "hash_of takes 1 input, but this gives it " + given.length + ".", "");
        else if (given[0] !== ty.INT && given[0] !== ty.STRING && given[0] !== ty.BOOL && given[0] !== ty.UNKNOWN && !given[0].isEnum) this.addAt(e.args[0], "hash_of takes an int, string, bool or enum, but this is " + this.withArticle(given[0]) + ".", "");
        return ty.INT;
      }
      if (BUILTINS.has(e.name)) return this.checkBuiltin(e, given);
      if (!named) {
        this.reportUnknownFunction(e);
        return ty.UNKNOWN;
      }
      this.checkPrivate(named.name, e);
      this.noteCall(named.name);
      e.fn = named;
      if (given.length !== named.inputs.length) {
        const shown = named.inputs.map((input, i) => input.name + ": " + sig.inputs[i].name).join(", ");
        this.addAt(e, named.name + " takes " + countWords(named.inputs.length) + ", but this gives it " + given.length + ".", "It's made as " + named.name + "(" + shown + ").");
        return sig.ret;
      }
      this.checkInputs(e, named.inputs.map((input, i) => ({ name: input.name, type: sig.inputs[i] })), given);
      return sig.ret;
    }
    checkValueCall(e, fnType) {
      const inputs = fnType.args;
      const given = e.args.map((a, i) => this.checkWanting(a, i < inputs.length ? inputs[i] : this.ty.NOTHING));
      let what = e.name;
      let whose = e.name;
      if (!e.name) {
        what = "This function";
        whose = "this function";
      } else if (e.viaField) what = "The field " + e.name;
      if (given.length !== inputs.length) {
        this.addAt(e, what + " takes " + countWords(inputs.length) + ", but this gives it " + given.length + ".", "");
        return fnType.ret;
      }
      given.forEach((g, i) => {
        if (g === this.ty.NOTHING) this.addAt(e.args[i], "This doesn't give back a value, so it can't be an input.", "");
        else if (g !== this.ty.UNKNOWN && g !== inputs[i]) this.addAt(e.args[i], "Input " + (i + 1) + " of " + whose + " must be " + this.withArticle(inputs[i]) + ", but this is " + this.withArticle(g) + ".", "");
      });
      return fnType.ret;
    }
    checkBuiltin(e, given) {
      const ty = this.ty;
      const name = e.name;
      e.builtin = name;
      if (NOT_HERE.has(name)) {
        this.addAt(e, name + " reaches into Windows' memory, which the playground doesn't have.", "Try this program with jamo.exe on Windows.");
        return ty.UNKNOWN;
      }
      let wanted = [];
      let types = [];
      let answer = ty.STRING;
      if (name === "args") answer = ty.arrayOf(ty.STRING);
      if (name === "read_file" || name === "exists") wanted = ["path"];
      if (name === "write_file") {
        wanted = ["path", "text"];
        answer = ty.NOTHING;
      }
      if (name === "exists") answer = ty.BOOL;
      if (name === "byte") {
        wanted = ["text", "index"];
        types = [ty.STRING, ty.INT];
        answer = ty.INT;
      }
      if (name === "fail") {
        wanted = ["message"];
        answer = ty.NOTHING;
      }
      if (name === "wide") {
        wanted = ["text"];
        answer = ty.INT;
      }
      if (name === "memory_text") {
        wanted = ["address", "bytes"];
        types = [ty.INT, ty.INT];
        answer = ty.STRING;
      }
      if (name === "memory") {
        wanted = ["bytes"];
        types = [ty.INT];
        answer = ty.INT;
      }
      const isFloat = name.length > 7 && name[name.length - 3] === "f";
      if (name.startsWith("peek_")) {
        wanted = ["address", "offset"];
        types = [ty.INT, ty.INT];
        answer = isFloat ? ty.FLOAT : ty.INT;
      }
      if (name.startsWith("poke_")) {
        wanted = ["address", "offset", "value"];
        types = [ty.INT, ty.INT, isFloat ? ty.FLOAT : ty.INT];
        answer = ty.NOTHING;
      }
      if (given.length !== wanted.length) {
        this.addAt(e, name + " takes " + countWords(wanted.length) + ", but this gives it " + given.length + ".", "");
        return answer;
      }
      given.forEach((g, i) => {
        const t = types.length > 0 ? types[i] : ty.STRING;
        if (g !== t && g !== ty.UNKNOWN) this.addAt(e.args[i], "The input " + wanted[i] + " must be " + this.withArticle(t) + ", but this is " + this.withArticle(g) + ".", "");
      });
      return answer;
    }
    // callback(f) gives Windows the address of a Jamo function to call back
    checkCallback(e) {
      const ty = this.ty;
      e.builtin = "callback";
      if (e.args.length !== 1 || e.args[0].k !== "name") {
        this.addAt(e, "callback takes the name of one function.", "Like this: callback(on_message)");
        return ty.INT;
      }
      const input = e.args[0];
      const name = input.name;
      if (!this.functions.has(name) || this.functions.get(name).dll !== "") {
        this.addAt(input, "There's no Jamo function called " + name + ".", "");
        return ty.INT;
      }
      const fn = this.functions.get(name);
      this.checkPrivate(name, input);
      if (fn.inputs.length > MOST_CALLBACK_INPUTS) this.addAt(input, name + " takes " + countWords(fn.inputs.length) + ", but a callback can take up to 4.", "");
      for (const argument of fn.inputs) {
        const t = this.resolve(argument.type);
        if (t !== ty.INT && t !== ty.BOOL) this.addAt(input, "A callback's inputs must be ints or bools, but " + argument.name + " is " + this.withArticle(t) + ".", "");
      }
      const answer = this.resolve(fn.ret);
      if (answer !== ty.NOTHING && answer !== ty.INT && answer !== ty.BOOL) this.addAt(input, "A callback can answer with int or bool, but " + name + " answers with " + this.withArticle(answer) + ".", "");
      this.noteCall(name);
      e.fn = fn;
      e.args = [];
      return ty.INT;
    }
    nameFunction(e, name) {
      if (e.k === "lambda" && e.name === "" && name !== "") e.name = name;
    }

    // --- Functions written in place ---

    checkLambda(e) {
      if (e.fnInfo) return e.type;
      this.lambdaCount++;
      const ty = this.ty;
      const fn = { name: "(lambda " + this.lambdaCount + ")", isLambda: true, line: e.line, column: e.column, length: e.length, file: e.file, owner: null, params: [] };
      if (e.name !== "") fn.name = e.name + " " + fn.name;
      const paramTypes = e.params.map((p) => this.resolve(p.type));
      e.params.forEach((p, i) => this.checkTypeExists(paramTypes[i], p));
      this.lambdas.push({ scopes: this.scopes, current: this.current, user: this.user, loopsOpen: this.loopsOpen, captured: [] });
      this.current = fn;
      this.user = fn.name;
      this.loopsOpen = 0;
      this.scopes = [new Map(), new Map()];
      e.params.forEach((p, i) => {
        const v = { name: p.name, type: paramTypes[i], js: this.jsName(p.name), readOnly: false, used: false, warn: false, spot: p, capture: -1 };
        fn.params.push(v);
        const scope = this.scopes[this.scopes.length - 1];
        if (scope.has(p.name)) this.add(p.line, p.column, p.length, e.file, "There's already an input called " + p.name + ".", "");
        else scope.set(p.name, v);
      });
      let answer;
      if (e.block) {
        answer = e.declaredRet ? this.resolve(e.declaredRet) : ty.NOTHING;
        fn.retType = answer;
        this.checkStatements(e.block);
        this.warnUnused();
        if (answer !== ty.NOTHING && !this.alwaysReturns(e.block)) this.add(e.line, e.column, e.length, e.file, "This function must return " + this.withArticle(answer) + " on every path, but it can reach its end without one.", "Add a return before its end. A while doesn't count, and an if needs an else that returns too.");
        fn.body = e.block;
      } else {
        const declared = e.declaredRet ? this.resolve(e.declaredRet) : null;
        fn.retType = declared || ty.UNKNOWN;
        const got = this.checkWanting(e.body, declared || ty.NOTHING);
        answer = declared || got;
        if (declared && got !== ty.UNKNOWN && got !== declared) {
          if (got === ty.NOTHING) this.addAt(e.body, "This doesn't give back a value, but the function says it gives back " + this.withArticle(declared) + ".", "");
          else if (declared === ty.NOTHING) this.addAt(e.body, "This gives back " + this.withArticle(got) + ", but the function says it gives back nothing.", "");
          else this.addAt(e.body, "This gives back " + this.withArticle(got) + ", but the function says it gives back " + this.withArticle(declared) + ".", "");
        }
        if (answer === ty.UNKNOWN) answer = ty.NOTHING;
        fn.retType = answer;
        fn.body = [{ k: answer === ty.NOTHING ? "call" : "return", value: e.body, line: e.line, column: e.column, length: e.length, file: e.file }];
      }
      const frame = this.lambdas.pop();
      this.scopes = frame.scopes;
      this.current = frame.current;
      this.user = frame.user;
      this.loopsOpen = frame.loopsOpen;
      // Each captured value is read where the function is written
      fn.captured = frame.captured.map((c) => ({ inner: c, outer: this.findVariable(c.name) }));
      for (const c of fn.captured) if (c.outer) this.noteGlobalRead(c.outer);
      this.noteCall(fn.name);
      e.fnInfo = fn;
      return ty.funcOf(paramTypes, answer);
    }

    // --- Interfaces ---

    toInterface(e, got, wanted) {
      if (got === wanted || !wanted.isInterface || !got.isStruct || got.isInterface) return got;
      const methods = [];
      for (const field of wanted.fields) {
        const fn = this.functions.get(got.name + "." + field.name);
        if (!fn) {
          this.addAt(e, got.name + " can't be " + this.withArticle(wanted) + ", because it has no " + field.name + " function.", wanted.name + " needs " + field.name + " to be " + field.type.name + ".");
          return this.ty.UNKNOWN;
        }
        const sig = this.signatureOf(fn);
        const has = this.ty.funcOf(sig.inputs.slice(1), sig.ret);
        if (has !== field.type) {
          this.addAt(e, got.name + " can't be " + this.withArticle(wanted) + ", because its " + field.name + " is " + has.name + ".", wanted.name + " needs " + field.name + " to be " + field.type.name + ".");
          return this.ty.UNKNOWN;
        }
        this.noteCall(fn.name);
        methods.push(fn);
      }
      const inner = Object.assign({}, e);
      this.become(e, { k: "toiface", inner, methods, type: wanted });
      return wanted;
    }

    // --- Generics ---
    // A generic function or struct is a pattern. Each set of real types it's used with gets its own copy, with the
    // types swapped in, and only the copies are checked and made into code, like C++ templates

    addGenericFunction(fn) {
      if (!fn.owner) {
        this.checkTypeParams(fn.typeParams);
        if (fn.name === "main") this.add(fn.line, fn.column, fn.length, fn.file, "main can't have types.", "");
        if (this.claimName(fn.name, fn, "function")) this.genericFunctions.set(fn.name, fn);
        return;
      }
      // A method of a generic struct, like Box<T>.get
      const base = fn.owner.name;
      const s = fn.ownerSpot;
      if (!this.genericStructs.has(base)) {
        if (this.structs.has(base)) this.add(s.line, s.column, s.length, fn.file, base + " has no types, so its methods don't either.", "");
        else this.add(s.line, s.column, s.length, fn.file, "There's no generic struct called " + base + ", so it can't have this method.", "");
        return;
      }
      const decl = this.genericStructs.get(base);
      if (decl.typeParams.length !== fn.typeParams.length) {
        this.add(s.line, s.column, s.length, fn.file, base + " has " + typeWords(decl.typeParams.length) + ", but this gives it " + fn.typeParams.length + ".", "");
        return;
      }
      this.checkTypeParams(fn.typeParams);
      if (this.claimName(fn.name, fn, "function")) this.genericMethods.set(fn.name, fn);
    }
    paramTypes(pattern) {
      return pattern.typeParams.map((p) => this.ty.named(p.name));
    }
    usesParams(t, params) {
      if (params.includes(t)) return true;
      if (t.isArray) return this.usesParams(t.elem, params);
      if (t.isGeneric) return t.args.some((a) => this.usesParams(a, params));
      return false;
    }
    substitute(t, from, to) {
      const i = from.indexOf(t);
      if (i >= 0) return to[i];
      if (t.isArray) return this.ty.arrayOf(this.substitute(t.elem, from, to));
      if (t.isGeneric) return this.ty.generic(t.base, t.args.map((a) => this.substitute(a, from, to)));
      if (t.isFunction) return this.ty.funcOf(t.args.map((a) => this.substitute(a, from, to)), this.substitute(t.ret, from, to));
      return t;
    }
    // Works out a generic function's types by matching an input's type in the pattern with what was given
    workOutTypes(pattern, given, params, found) {
      if (given === this.ty.UNKNOWN || given === this.ty.NOTHING) return;
      const i = params.indexOf(pattern);
      if (i >= 0) {
        if (!found[i]) found[i] = given;
        return;
      }
      if (pattern.isArray && given.isArray) return this.workOutTypes(pattern.elem, given.elem, params, found);
      if (pattern.isGeneric && given.isGeneric && pattern.base === given.base) {
        if (pattern.args.length !== given.args.length) return;
        pattern.args.forEach((a, k) => this.workOutTypes(a, given.args[k], params, found));
      }
      if (pattern.isFunction && given.isFunction) {
        if (pattern.args.length !== given.args.length) return;
        pattern.args.forEach((a, k) => this.workOutTypes(a, given.args[k], params, found));
        this.workOutTypes(pattern.ret, given.ret, params, found);
      }
    }
    // Fills in a generic struct's fields once it's given real types. Answers false when it can't be
    makeGenericStruct(t, spot) {
      if (t.isStruct) return true;
      const base = t.base;
      if (!this.genericStructs.has(base)) {
        if (this.structs.has(base)) this.add(spot.line, spot.column, spot.length, spot.file, base + " has no types, so it can't be given any.", "");
        else this.add(spot.line, spot.column, spot.length, spot.file, "There's no generic struct called " + base + ".", didYouMean(closest(base, [...this.genericStructs.keys()].sort(byBytes)), ""));
        return false;
      }
      const decl = this.genericStructs.get(base);
      if (t.args.length !== decl.typeParams.length) {
        this.add(spot.line, spot.column, spot.length, spot.file, base + " takes " + typeWords(decl.typeParams.length) + ", but this gives it " + t.args.length + ".", "");
        return false;
      }
      const before = this.errors.count();
      for (const a of t.args) this.checkTypeExists(a, spot);
      if (this.errors.count() !== before) return false;
      this.copiesMade++;
      if (this.copiesMade > MOST_GENERIC_COPIES) {
        if (this.copiesMade === MOST_GENERIC_COPIES + 1) this.add(spot.line, spot.column, spot.length, spot.file, "This makes too many copies of generics, like a struct that holds a bigger copy of itself.", "A program can use up to 500 different sets of types.");
        return false;
      }
      const params = this.paramTypes(decl);
      const fields = decl.fields.map((f) => ({ name: f.name, type: this.substitute(this.resolveWith(f.type, {}), params, t.args), spot: f }));
      t.isStruct = true;
      t.fields = fields.map((f) => ({ name: f.name, type: f.type }));
      for (const f of fields) this.checkTypeExists(f.type, { line: f.spot.line, column: f.spot.column, length: f.spot.length, file: decl.file });
      this.checkStructIsntEndless(t, t.name, decl);
      return true;
    }
    // The copy of a generic function or method for these types, made the first time it's needed. It joins the
    // list of functions, so it gets checked after the ones before it
    makeGenericCopy(pattern, args, name, spot) {
      if (this.functions.has(name)) return this.functions.get(name);
      this.copiesMade++;
      if (this.copiesMade > MOST_GENERIC_COPIES) {
        if (this.copiesMade === MOST_GENERIC_COPIES + 1) this.add(spot.line, spot.column, spot.length, spot.file, "This makes too many copies of generics, like a function that calls itself with a bigger type.", "A program can use up to 500 different sets of types.");
        return null;
      }
      const copy = structuredClone(Object.assign({}, pattern, { typeMap: null, signature: null, ownerType: null }));
      copy.name = name;
      copy.typeParams = [];
      copy.typeMap = new Map(pattern.typeParams.map((p, i) => [p.name, args[i]]));
      this.functions.set(name, copy);
      this.functionList.push(copy);
      this.copyOf.set(name, pattern);
      this.madeFrom.set(name, { by: this.current ? this.current.name : "", line: spot.line, column: spot.column, length: spot.length, file: spot.file });
      const sig = this.signatureOf(copy);
      for (const t of sig.inputs) this.checkTypeExists(t, spot);
      this.checkTypeExists(sig.ret, spot);
      return copy;
    }
    checkGenericCall(e, pattern) {
      const ty = this.ty;
      const params = this.paramTypes(pattern);
      const typesGiven = e.typeArgs.length > 0;
      const found = params.map(() => null);
      if (typesGiven && e.typeArgs.length !== params.length) {
        for (const a of e.args) this.checkExpression(a);
        this.addAt(e, pattern.name + " takes " + typeWords(params.length) + ", but this gives it " + e.typeArgs.length + ".", "");
        return ty.UNKNOWN;
      }
      if (typesGiven) {
        const before = this.errors.count();
        e.typeArgs.forEach((a, i) => {
          found[i] = this.resolve(a);
          this.checkTypeExists(found[i], e);
        });
        if (this.errors.count() !== before) {
          for (const a of e.args) this.checkExpression(a);
          return ty.UNKNOWN;
        }
      }
      const patternInputs = pattern.inputs.map((input) => this.resolveWith(input.type, {}));
      // An input whose type is already known is checked wanting it, so an empty [ ] works there
      const given = e.args.map((a, i) => {
        let wanted = ty.NOTHING;
        if (i < patternInputs.length) {
          if (typesGiven) wanted = this.substitute(patternInputs[i], params, found);
          else if (!this.usesParams(patternInputs[i], params)) wanted = patternInputs[i];
        }
        return this.checkWanting(a, wanted);
      });
      if (given.length !== patternInputs.length) {
        this.addAt(e, pattern.name + " takes " + countWords(patternInputs.length) + ", but this gives it " + given.length + ".", "");
        return ty.UNKNOWN;
      }
      if (!typesGiven) {
        // An input that gives back nothing can't tell what a type is, so that's the mistake to show
        const nothing = given.indexOf(ty.NOTHING);
        if (nothing >= 0) {
          this.addAt(e.args[nothing], "This doesn't give back a value, so it can't be an input.", "");
          return ty.UNKNOWN;
        }
        given.forEach((g, i) => this.workOutTypes(patternInputs[i], g, params, found));
        for (let i = 0; i < params.length; i++) {
          if (found[i]) continue;
          if (given.includes(ty.UNKNOWN)) return ty.UNKNOWN;
          // An input of the wrong shape, like 5 for [T], says more than the missing type
          for (let j = 0; j < given.length; j++) {
            const wanted = patternInputs[j];
            let wrongShape = wanted.isArray && !given[j].isArray;
            if (wanted.isGeneric && !(given[j].isGeneric && given[j].base === wanted.base)) wrongShape = true;
            if (wrongShape && given[j] !== ty.NOTHING) {
              this.addAt(e.args[j], "The input " + pattern.inputs[j].name + " must be " + this.withArticle(wanted) + ", but this is " + this.withArticle(given[j]) + ".", "");
              return ty.UNKNOWN;
            }
          }
          this.addAt(e, "Jamo can't work out " + params[i].name + " for " + pattern.name + " from its inputs.", "Give the types in < >, like " + pattern.name + "<int>(...)");
          return ty.UNKNOWN;
        }
      }
      const name = pattern.name + "<" + found.map((t) => t.name).join(", ") + ">";
      const made = this.makeGenericCopy(pattern, found, name, e);
      if (!made) return ty.UNKNOWN;
      e.fn = made;
      this.noteCall(name);
      const sig = this.signatureOf(made);
      given.forEach((g, i) => {
        if (g === ty.NOTHING) this.addAt(e.args[i], "This doesn't give back a value, so it can't be an input.", "");
        else if (g !== ty.UNKNOWN && g !== sig.inputs[i]) this.addAt(e.args[i], "The input " + made.inputs[i].name + " must be " + this.withArticle(sig.inputs[i]) + ", but this is " + this.withArticle(g) + ".", "");
      });
      return sig.ret;
    }
  }

  function check(program, errors) {
    const checker = new Checker(program, errors);
    return checker.check();
  }

  Object.assign(J, { Types, check });
})();
