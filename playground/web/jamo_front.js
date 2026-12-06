// Jamo in the browser, part 1: text, errors, the lexer and the parser.
// A port of compiler/lexer.jamo and compiler/parser.jamo. Source text is kept as UTF-8 bytes in a JS string
// (one char per byte), so lengths, columns and text[i] work on bytes the way jamo.exe does.
(function () {
  "use strict";
  const J = (globalThis.JamoLang = globalThis.JamoLang || {});

  // --- Text as bytes ---

  function toBytes(text) {
    const raw = new TextEncoder().encode(text);
    let out = "";
    for (let i = 0; i < raw.length; i += 8192) out += String.fromCharCode.apply(null, raw.subarray(i, i + 8192));
    return out;
  }

  function fromBytes(bytes) {
    const raw = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) raw[i] = bytes.charCodeAt(i) & 255;
    return new TextDecoder().decode(raw);
  }

  // --- Errors ---

  const MOST_MESSAGES = 20;

  class Errors {
    constructor() {
      this.files = [];
      this.current = -1;
      this.messages = [];
      this.warnings = [];
    }
    addFile(name, source) {
      this.files.push({ name, source });
      this.current = this.files.length - 1;
      return this.current;
    }
    add(line, column, length, file, words, hint) {
      if (this.messages.length < MOST_MESSAGES) this.messages.push({ line, column, length, file: file < 0 ? this.current : file, words, hint: hint || "" });
    }
    // The built-in libraries are tested already, and their warnings would only get in the way
    warn(line, column, length, file, words, hint) {
      const where = file < 0 ? this.current : file;
      if (this.files[where].name.endsWith(" (built in)")) return;
      this.warnings.push({ line, column, length, file: where, words, hint: hint || "" });
    }
    full() {
      return this.messages.length >= MOST_MESSAGES;
    }
    count() {
      return this.messages.length;
    }
    textOf(message, label) {
      const file = this.files[message.file];
      let out = file.name + " line " + message.line + ": " + label + message.words + "\n";
      const lines = file.source.split("\n");
      if (message.line >= 1 && message.line - 1 < lines.length) {
        const text = lines[message.line - 1].replace(/\r/g, "");
        let shown = "";
        for (let i = 0; i < text.length; i++) {
          const code = text.charCodeAt(i);
          shown += code === 9 ? " " : code < 32 || code >= 127 ? "?" : text[i];
        }
        out += "    " + shown + "\n";
        let length = Math.min(message.length, text.length - message.column);
        if (length < 1) length = 1;
        out += "    " + " ".repeat(Math.max(0, message.column)) + "^".repeat(length) + "\n";
      }
      if (message.hint !== "") out += message.hint + "\n";
      return out;
    }
    text() {
      return this.messages.map((m) => this.textOf(m, "")).join("");
    }
    warningsText() {
      const sorted = this.warnings.slice().sort((a, b) => (a.file !== b.file ? a.file - b.file : a.line - b.line));
      return sorted.slice(0, MOST_MESSAGES).map((m) => this.textOf(m, "Warning: ")).join("");
    }
  }

  // --- Tokens ---

  const T = {
    END: 0, NEWLINE: 1, NAME: 2, NUMBER: 3, FLOAT: 4, STRING: 5, FSTART: 6, FTEXT: 7, FEND: 8,
    FUNC: 9, EXTERN: 10, USE: 11, STRUCT: 12, ENUM: 13, CONST: 14, MATCH: 15, CASE: 16, ENDW: 17, VAR: 18,
    IF: 19, ELIF: 20, ELSE: 21, WHILE: 22, FOR: 23, IN: 24, BREAK: 25, CONTINUE: 26, AND: 27, OR: 28, NOT: 29,
    RETURN: 30, TRUE: 31, FALSE: 32, PRINT: 33, INT: 34, FLOATW: 35, BOOL: 36, STRINGW: 37, LEN: 38,
    LPAREN: 39, RPAREN: 40, LBRACKET: 41, RBRACKET: 42, LBRACE: 43, RBRACE: 44, COLON: 45, COMMA: 46,
    ASSIGN: 47, DOT: 48, DOTDOT: 49, PLUSA: 50, MINUSA: 51, STARA: 52, SLASHA: 53, PLUS: 54, MINUS: 55,
    STAR: 56, SLASH: 57, PERCENT: 58, EQ: 59, NE: 60, LT: 61, GT: 62, LE: 63, GE: 64, TRY: 65, CATCH: 66, ARROW: 67,
  };
  const KEYWORDS = {
    func: T.FUNC, use: T.USE, extern: T.EXTERN, struct: T.STRUCT, enum: T.ENUM, const: T.CONST, match: T.MATCH,
    case: T.CASE, end: T.ENDW, var: T.VAR, if: T.IF, elif: T.ELIF, else: T.ELSE, and: T.AND, or: T.OR, not: T.NOT,
    while: T.WHILE, for: T.FOR, in: T.IN, break: T.BREAK, continue: T.CONTINUE, return: T.RETURN, true: T.TRUE,
    false: T.FALSE, print: T.PRINT, int: T.INT, float: T.FLOATW, bool: T.BOOL, string: T.STRINGW, len: T.LEN,
    try: T.TRY, catch: T.CATCH,
  };
  const SYMBOLS = { 40: T.LPAREN, 41: T.RPAREN, 91: T.LBRACKET, 123: T.LBRACE, 125: T.RBRACE, 93: T.RBRACKET, 58: T.COLON, 44: T.COMMA, 61: T.ASSIGN, 43: T.PLUS, 45: T.MINUS, 42: T.STAR, 47: T.SLASH, 37: T.PERCENT, 60: T.LT, 62: T.GT };

  const isLetter = (c) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 95;
  const isDigit = (c) => c >= 48 && c <= 57;
  const startsStatement = (k) => [T.FUNC, T.STRUCT, T.ENUM, T.USE, T.ENDW, T.VAR, T.IF, T.ELIF, T.ELSE, T.WHILE, T.FOR, T.MATCH, T.CASE, T.BREAK, T.CONTINUE, T.RETURN, T.PRINT, T.TRY, T.CATCH].includes(k);
  const leavesLineOpen = (k) => k === T.COMMA || k === T.ASSIGN || k === T.DOTDOT || (k >= T.PLUSA && k <= T.GE) || k === T.AND || k === T.OR || k === T.NOT || k === T.ARROW;

  const FLOAT_TOO_LARGE = "179769313486231580793728971405303415079934132710037826936173778980444968292764750946649017977587207096330286416692887910946555547851940402630657488671505820681908902000708383676273854845817711531764475730270069855571366959622842914819860834936475292719074168444365510704342711559699508093042880177904174497792";
  const LARGEST = 9223372036854775807n;

  function floatInRange(text) {
    const dot = text.indexOf(".");
    let whole = text.slice(0, dot).replace(/^0+/, "");
    if (whole !== "") return whole.length < FLOAT_TOO_LARGE.length || (whole.length === FLOAT_TOO_LARGE.length && whole < FLOAT_TOO_LARGE);
    const parts = text.slice(dot + 1).replace(/0+$/, "");
    if (parts === "") return true;
    return Number("0." + parts) !== 0;
  }

  function describeLetter(source, at) {
    const code = source.charCodeAt(at);
    if (code >= 128) return "This character isn't allowed here. Non-English text can only go in comments and quoted text.";
    if (code < 32 || code === 127) return "This file has a control character here, which can't be part of Jamo code.";
    if (code === 46) return "A decimal number needs a digit before its dot, like 0.5.";
    return "Jamo doesn't use the character " + source[at] + " here.";
  }

  function lex(source) {
    const tokens = [];
    const errors = [];
    const size = source.length;
    let at = 0, line = 1, lineStart = 0, openBrackets = 0;
    let braces = [];
    if (size >= 3 && source.charCodeAt(0) === 239 && source.charCodeAt(1) === 187 && source.charCodeAt(2) === 191) at = lineStart = 3;
    const code = (p, otherwise) => (p < size ? source.charCodeAt(p) : otherwise);
    const error = (l, c, len, words, hint) => {
      if (errors.length < MOST_MESSAGES) errors.push({ line: l, column: c, length: len, words, hint });
    };
    const add = (kind, start, length) => {
      const t = { kind, text: source.slice(start, start + length), value: "", number: 0n, real: 0, line, column: start - lineStart, length };
      tokens.push(t);
      return t;
    };
    // Quoted text up to its closing quote, or in an f-string up to its next {. 0 closed, 1 brace, 2 never closed
    const readText = (isF, value) => {
      while (at < size && source.charCodeAt(at) !== 10) {
        const inside = source.charCodeAt(at);
        const after = code(at + 1, 10);
        if (inside === 34) {
          at++;
          return 0;
        }
        if (isF && (inside === 123 || inside === 125) && after === inside) {
          value.push(source[at]);
          at += 2;
        } else if (isF && inside === 123) {
          at++;
          return 1;
        } else if (isF && inside === 125) {
          error(line, at - lineStart, 1, "This } has no { before it.", "To show a } in an f-string, write }}.");
          at++;
        } else if (inside !== 92) {
          value.push(source[at]);
          at++;
        } else if (after === 10) {
          at++;
        } else if (after === 110 || after === 116 || after === 114 || after === 34 || after === 92) {
          value.push(after === 110 ? "\n" : after === 116 ? "\t" : after === 114 ? "\r" : String.fromCharCode(after));
          at += 2;
        } else {
          error(line, at - lineStart, 2, "Jamo doesn't have this escape.", "The escapes are \\n \\t \\r \\\" and \\\\.");
          at += 2;
        }
      }
      return 2;
    };
    const readFstringPart = () => {
      const start = at;
      const value = [];
      const end = readText(true, value);
      if (end === 2) {
        error(line, start - lineStart, at - start, "This f-string never closes.", "Put a \" at its end. For a new line inside text, write \\n.");
        braces = [];
        return;
      }
      if (value.length > 0) add(T.FTEXT, start, at - start - 1).value = value.join("");
      if (end === 1) add(T.LBRACE, at - 1, 1);
      else {
        add(T.FEND, at - 1, 1);
        braces.pop();
      }
    };
    const readNumber = () => {
      const start = at;
      let number = 0n;
      let tooLarge = false;
      while (at < size && isDigit(source.charCodeAt(at))) {
        const digit = BigInt(source.charCodeAt(at) - 48);
        let limit = (LARGEST - digit) / 10n;
        if (digit === 8n) limit += 1n;
        if (number > limit) tooLarge = true;
        else number = number * 10n + digit;
        at++;
      }
      if (at + 1 < size && source.charCodeAt(at) === 46 && isDigit(source.charCodeAt(at + 1))) {
        at++;
        while (at < size && isDigit(source.charCodeAt(at))) at++;
        const text = source.slice(start, at);
        if (!floatInRange(text)) {
          error(line, start - lineStart, at - start, "This decimal number is too large or too small for a float.", "");
          return;
        }
        add(T.FLOAT, start, at - start).real = Number(text);
        return;
      }
      let dotWithoutDigit;
      if (at + 1 >= size) dotWithoutDigit = at < size && source.charCodeAt(at) === 46;
      else dotWithoutDigit = source.charCodeAt(at) === 46 && source.charCodeAt(at + 1) !== 46;
      if (dotWithoutDigit) {
        error(line, start - lineStart, at - start + 1, "A decimal number needs a digit after its dot.", "Like this: " + source.slice(start, at) + ".0");
        at++;
        return;
      }
      if (at < size && isLetter(source.charCodeAt(at))) {
        error(line, start - lineStart, at - start, "A name can't start with a number.", "");
        while (at < size && (isLetter(source.charCodeAt(at)) || isDigit(source.charCodeAt(at)))) at++;
      } else if (tooLarge) {
        error(line, start - lineStart, at - start, "This number is too large for 64 bits.", "The largest int is 9223372036854775807.");
      } else {
        add(T.NUMBER, start, at - start).number = number;
      }
    };
    const readSymbol = (letter, next) => {
      let kind = letter === 46 ? (isDigit(next) ? T.END : T.DOT) : SYMBOLS[letter] === undefined ? T.END : SYMBOLS[letter];
      const n = braces.length;
      if (kind === T.LBRACE && n > 0) braces[n - 1]++;
      if (kind === T.RBRACE && n > 0) braces[n - 1]--;
      if (n === 0 && (kind === T.LPAREN || kind === T.LBRACKET || kind === T.LBRACE)) openBrackets++;
      if (n === 0 && openBrackets > 0 && (kind === T.RPAREN || kind === T.RBRACKET || kind === T.RBRACE)) openBrackets--;
      if (kind === T.END) error(line, at - lineStart, 1, describeLetter(source, at), "");
      else add(kind, at, 1);
      at++;
    };
    while (at < size && errors.length < MOST_MESSAGES) {
      const letter = source.charCodeAt(at);
      const next = code(at + 1, 0);
      if (letter === 32 || letter === 9 || letter === 13) at++;
      else if (letter === 10) {
        if (braces.length > 0) {
          error(line, at - lineStart, 1, "This f-string has a { that never gets its }.", "");
          braces = [];
        }
        if (openBrackets === 0 && (tokens.length === 0 || !leavesLineOpen(tokens[tokens.length - 1].kind))) add(T.NEWLINE, at, 1);
        at++;
        line++;
        lineStart = at;
      } else if (letter === 35) {
        while (at < size && source.charCodeAt(at) !== 10) at++;
      } else if (isLetter(letter) && !(letter === 102 && next === 34)) {
        const start = at;
        while (at < size && (isLetter(source.charCodeAt(at)) || isDigit(source.charCodeAt(at)))) at++;
        const wordText = source.slice(start, at);
        const word = Object.prototype.hasOwnProperty.call(KEYWORDS, wordText) ? KEYWORDS[wordText] : T.NAME;
        if (openBrackets > 0 && startsStatement(word) && tokens.length > 0 && tokens[tokens.length - 1].line !== line) {
          openBrackets = 0;
          add(T.NEWLINE, start, 0);
        }
        add(word, start, at - start);
      } else if (isDigit(letter)) readNumber();
      else if (letter === 34) {
        const start = at;
        const value = [];
        at++;
        if (readText(false, value) === 0) add(T.STRING, start, at - start).value = value.join("");
        else error(line, start - lineStart, at - start, "This text never closes.", "Put a \" at its end. For a new line inside text, write \\n.");
      } else if (letter === 102 && next === 34) {
        add(T.FSTART, at, 2);
        at += 2;
        braces.push(0);
        readFstringPart();
      } else if (letter === 125 && braces.length > 0 && braces[braces.length - 1] === 0) {
        add(T.RBRACE, at, 1);
        at++;
        readFstringPart();
      } else if (letter === 46 && next === 46) {
        add(T.DOTDOT, at, 2);
        at += 2;
      } else if (next === 61 && (letter === 43 || letter === 45 || letter === 42 || letter === 47)) {
        add(letter === 43 ? T.PLUSA : letter === 45 ? T.MINUSA : letter === 42 ? T.STARA : T.SLASHA, at, 2);
        at += 2;
      } else if (letter === 61 && next === 61) {
        add(T.EQ, at, 2);
        at += 2;
      } else if (letter === 33 && next === 61) {
        add(T.NE, at, 2);
        at += 2;
      } else if (letter === 60 && next === 61) {
        add(T.LE, at, 2);
        at += 2;
      } else if (letter === 62 && next === 61) {
        add(T.GE, at, 2);
        at += 2;
      } else if (letter === 61 && next === 62) {
        add(T.ARROW, at, 2);
        at += 2;
      } else readSymbol(letter, next);
    }
    if (braces.length > 0) error(line, at - lineStart, 1, "This f-string has a { that never gets its }.", "");
    add(T.NEWLINE, size, 0);
    add(T.END, size, 0);
    return { tokens, errors };
  }

  // --- Types as the parser sees them ---
  // Kept as small objects; the checker turns each into a Type it knows (see jamo_check.js)

  const TY = {
    int: { k: "int" }, float: { k: "float" }, bool: { k: "bool" }, string: { k: "string" }, nothing: { k: "nothing" },
  };

  // --- Parser ---

  const DEEPEST = 200;
  const TALLEST = 1000;
  const OP = { [T.PLUS]: "+", [T.MINUS]: "-", [T.STAR]: "*", [T.SLASH]: "/", [T.PERCENT]: "%", [T.EQ]: "==", [T.NE]: "!=", [T.LT]: "<", [T.GT]: ">", [T.LE]: "<=", [T.GE]: ">=" };
  const ASSIGN_OP = { [T.PLUSA]: "+", [T.MINUSA]: "-", [T.STARA]: "*", [T.SLASHA]: "/" };

  function lengthTo(sl, sc, slen, el, ec, elen) {
    return el !== sl ? slen : ec + elen - sc;
  }

  class Stop extends Error {}

  class Parser {
    constructor(tokens, errors, program, file) {
      this.tokens = tokens;
      this.errors = errors;
      this.program = program;
      this.file = file;
      this.at = 0;
      this.nesting = 0;
    }
    peek() {
      return this.tokens[this.at];
    }
    take() {
      const t = this.tokens[this.at];
      if (this.at + 1 < this.tokens.length) this.at++;
      return t;
    }
    is(kind) {
      return this.tokens[this.at].kind === kind;
    }
    skipNewlines() {
      while (this.is(T.NEWLINE)) this.take();
    }
    full() {
      return this.errors.length >= MOST_MESSAGES;
    }
    fail(words, hint) {
      const t = this.peek();
      this.failAt(t.line, t.column, t.length, words, hint);
    }
    failAt(line, column, length, words, hint) {
      if (this.errors.length < MOST_MESSAGES) this.errors.push({ line, column, length, words, hint: hint || "" });
      throw new Stop();
    }
    expect(kind, words, hint) {
      if (!this.is(kind)) this.fail(words, hint);
      return this.take();
    }
    expectLineEnd() {
      if (!this.is(T.NEWLINE) && this.at > 0) {
        const before = this.tokens[this.at - 1];
        if (before.kind === T.GT && this.peek().line > before.line) return;
      }
      if (!this.is(T.NEWLINE)) this.fail("Each statement goes on its own line, but there's more on this one.", this.lineEndHint());
      this.skipNewlines();
    }
    // Help for the usual reasons a line goes on: = where == was meant, braces, and else if
    lineEndHint() {
      const kind = this.peek().kind;
      if (kind === T.ASSIGN) return "To compare two values, use ==, like if a == 1.";
      if (kind === T.LBRACE || kind === T.RBRACE) return "Jamo doesn't use { and }. A block ends with a line that says end.";
      if (kind === T.IF && this.at > 0 && this.tokens[this.at - 1].kind === T.ELSE) return "Write elif instead of else if.";
      return "";
    }
    expectName(what) {
      const t = this.peek();
      if (t.kind >= T.FUNC && t.kind <= T.LEN) this.fail(t.text + " is a reserved word, so it can't be used as a name.", "Try a different name.");
      return this.expect(T.NAME, "This needs " + what + ".", "");
    }
    deeper(what) {
      this.nesting++;
      if (this.nesting > DEEPEST) this.fail("This " + what + " is nested too deeply.", "");
    }
    spot(t) {
      return { line: t.line, column: t.column, length: t.length, file: this.file };
    }
    expr(k, t, more) {
      return Object.assign({ k, line: t.line, column: t.column, length: t.length, file: this.file, depth: 0, type: null }, more);
    }

    // Types
    parseType() {
      if (this.is(T.INT)) return this.take(), TY.int;
      if (this.is(T.BOOL)) return this.take(), TY.bool;
      if (this.is(T.FLOATW)) return this.take(), TY.float;
      if (this.is(T.STRINGW)) return this.take(), TY.string;
      if (this.is(T.FUNC)) {
        this.take();
        this.deeper("type");
        this.expect(T.LPAREN, "A function type needs ( ) with its inputs' types.", "Like this: func(int, int): bool");
        const args = [];
        if (!this.is(T.RPAREN)) {
          for (;;) {
            args.push(this.parseType());
            if (!this.is(T.COMMA)) break;
            this.take();
          }
        }
        this.expect(T.RPAREN, "This function type needs a closing ).", "");
        let ret = TY.nothing;
        if (this.is(T.COLON)) {
          this.take();
          ret = this.parseType();
        }
        this.nesting--;
        return { k: "func", args, ret };
      }
      if (this.is(T.LBRACKET)) {
        this.take();
        this.deeper("type");
        const elem = this.parseType();
        this.nesting--;
        this.expect(T.RBRACKET, "This array type needs a closing ].", "");
        return { k: "array", elem };
      }
      if (this.is(T.NAME)) {
        const name = this.take();
        if (!this.is(T.LT)) return { k: "named", name: name.text };
        this.deeper("type");
        const args = this.parseTypeArgs();
        this.nesting--;
        return { k: "named", name: name.text, args };
      }
      if (this.at > 0 && this.tokens[this.at - 1].kind === T.COLON && this.is(T.NEWLINE)) this.fail("This needs a type after the :.", "Put a type there, like : int, or take the : away.");
      this.fail("This needs a type here.", "Jamo's types are int, float, bool and string, and [int] is an array of ints.");
    }
    parseTypeArgs() {
      this.take();
      const args = [];
      for (;;) {
        args.push(this.parseType());
        if (!this.is(T.COMMA)) break;
        this.take();
      }
      this.expect(T.GT, "These types need a closing >.", "Like this: Pair<string, int>");
      return args;
    }
    parseTypeParams(hint) {
      this.take();
      const params = [];
      for (;;) {
        const p = this.expectName("a name for a type, like T");
        params.push(Object.assign({ name: p.text }, this.spot(p)));
        if (!this.is(T.COMMA)) break;
        this.take();
      }
      this.expect(T.GT, "These types need a closing >.", hint);
      return params;
    }
    looksLikeTypeArgs() {
      let depth = 0;
      for (let i = this.at; i < this.tokens.length; i++) {
        const kind = this.tokens[i].kind;
        if (kind === T.LT) depth++;
        else if (kind === T.GT) {
          depth--;
          if (depth === 0) return i + 1 < this.tokens.length && (this.tokens[i + 1].kind === T.LPAREN || this.tokens[i + 1].kind === T.LBRACE);
        } else if (![T.NAME, T.INT, T.FLOATW, T.BOOL, T.STRINGW, T.LBRACKET, T.RBRACKET, T.COMMA].includes(kind)) return false;
      }
      return false;
    }

    // The top level
    parse() {
      this.skipNewlines();
      while (!this.is(T.END)) {
        try {
          this.parseTopLevel();
        } catch (e) {
          if (!(e instanceof Stop)) throw e;
          if (this.is(T.END) || this.full()) return;
          this.nesting = 0;
          this.take();
          while (![T.END, T.FUNC, T.STRUCT, T.ENUM, T.CONST, T.USE].includes(this.peek().kind)) this.take();
        }
        this.skipNewlines();
      }
    }
    parseTopLevel() {
      const t = this.peek();
      const nextKind = this.at + 1 < this.tokens.length ? this.tokens[this.at + 1].kind : T.END;
      if (t.kind === T.NAME && t.text === "private" && [T.FUNC, T.CONST, T.VAR, T.STRUCT, T.ENUM, T.EXTERN, T.USE].includes(nextKind)) {
        this.take();
        const made = (name) => this.program.privates.push({ name, file: this.file });
        if (this.is(T.FUNC)) made(this.parseFunction().name);
        else if (this.is(T.CONST)) made(this.parseConst().name);
        else if (this.is(T.VAR)) {
          const g = this.parseVar();
          made(g.name);
          this.program.globals.push(g);
        } else this.fail("Only functions, constants and variables outside functions can be private.", "Like this: private func helper()");
      } else if (t.kind === T.NAME && t.text === "interface" && nextKind === T.NAME) this.parseInterface();
      else if (t.kind === T.USE) this.parseUse();
      else if (t.kind === T.STRUCT) this.parseStruct();
      else if (t.kind === T.ENUM) this.parseEnum();
      else if (t.kind === T.CONST) this.parseConst();
      else if (t.kind === T.EXTERN) this.parseExtern();
      else if (t.kind === T.FUNC) this.parseFunction();
      else if (t.kind === T.VAR) this.program.globals.push(this.parseVar());
      else this.fail("Only functions, structs, enums, constants, variables, extern and use lines can go at the top level of a file.", "Put this code inside a function, like func main().");
    }
    parseUse() {
      this.take();
      const path = this.expect(T.STRING, "use needs a file name in quotes.", "Like this: use \"enemy.jamo\"");
      const use = Object.assign({ path: path.value, alias: "" }, this.spot(path));
      if (this.is(T.NAME) && this.peek().text === "as") {
        this.take();
        const alias = this.expectName("a name for the file");
        use.alias = alias.text;
        use.aliasSpot = this.spot(alias);
      }
      this.program.uses.push(use);
      this.expectLineEnd();
    }
    parseFields(keyword, what) {
      const fields = [];
      while (!this.is(T.ENDW)) {
        if (this.is(T.END)) this.failAt(keyword.line, keyword.column, keyword.length, "This " + what + " never gets its end.", "Add a line with end to finish it.");
        const name = this.expectName("a field name, like health: int");
        this.expect(T.COLON, "A field needs a type.", "Like this: " + name.text + ": int");
        const type = this.parseType();
        this.expectLineEnd();
        fields.push(Object.assign({ name: name.text, type }, this.spot(name)));
      }
      return fields;
    }
    parseStruct() {
      const keyword = this.take();
      const name = this.expectName("a struct name");
      const decl = Object.assign({ name: name.text, fields: [], typeParams: [] }, this.spot(name));
      if (this.is(T.LT)) decl.typeParams = this.parseTypeParams("Like this: Pair<string, int>");
      this.expectLineEnd();
      decl.fields = this.parseFields(keyword, "struct");
      this.take();
      this.expectLineEnd();
      this.program.structs.push(decl);
    }
    parseInputs(fn, inputs) {
      this.expect(T.LPAREN, "A function name needs ( after it.", fn ? "Like this: func " + fn + "()" : "");
      if (!this.is(T.RPAREN)) {
        for (;;) {
          const name = this.expectName("an input name");
          this.expect(T.COLON, "Inputs need a type.", "Like this: " + name.text + ": int");
          const type = this.parseExternType();
          inputs.push(Object.assign({ name: name.text, type, narrow: this.narrow }, this.spot(name)));
          if (!this.is(T.COMMA)) break;
          this.take();
        }
      }
      this.expect(T.RPAREN, "The inputs need a closing ).", "");
    }
    parseInterface() {
      const keyword = this.take();
      const name = this.expectName("an interface name");
      const decl = Object.assign({ name: name.text, fields: [], typeParams: [], isInterface: true }, this.spot(name));
      this.expectLineEnd();
      while (!this.is(T.ENDW)) {
        if (this.is(T.END)) this.failAt(keyword.line, keyword.column, keyword.length, "This interface never gets its end.", "Add a line with end to finish it.");
        this.expect(T.FUNC, "An interface lists the functions a struct needs, one on each line.", "Like this: func draw(screen: Gfx)");
        const method = this.expectName("a function name");
        const inputs = [];
        this.parseInputs(method.text, inputs);
        let ret = TY.nothing;
        if (this.is(T.COLON)) {
          this.take();
          ret = this.parseType();
        }
        this.expectLineEnd();
        decl.fields.push(Object.assign({ name: method.text, type: { k: "func", args: inputs.map((i) => i.type), ret } }, this.spot(method)));
      }
      this.take();
      this.expectLineEnd();
      this.program.structs.push(decl);
    }
    parseEnum() {
      const keyword = this.take();
      const name = this.expectName("an enum name");
      const decl = Object.assign({ name: name.text, members: [], carried: [], memberSpots: [] }, this.spot(name));
      this.expectLineEnd();
      while (!this.is(T.ENDW)) {
        if (this.is(T.END)) this.failAt(keyword.line, keyword.column, keyword.length, "This enum never gets its end.", "Add a line with end to finish it.");
        const member = this.expectName("a member name, like CALM");
        decl.members.push(member.text);
        decl.memberSpots.push(this.spot(member));
        const carried = [];
        if (this.is(T.LPAREN)) {
          this.take();
          for (;;) {
            const field = this.expectName("a name for what " + member.text + " carries, like radius: float");
            this.expect(T.COLON, "Each value a member carries needs a type.", "Like this: " + member.text + "(" + field.text + ": float)");
            carried.push(Object.assign({ name: field.text, type: this.parseType() }, this.spot(field)));
            if (!this.is(T.COMMA)) break;
            this.take();
          }
          this.expect(T.RPAREN, "This member needs a closing ) after what it carries.", "");
        }
        decl.carried.push(carried);
        this.expectLineEnd();
      }
      this.take();
      this.expectLineEnd();
      this.program.enums.push(decl);
    }
    parseConst() {
      this.take();
      const name = this.expectName("a constant's name");
      this.expect(T.ASSIGN, "A constant needs = and its value.", "Like this: const " + name.text + " = 64");
      const value = this.parseExpression();
      this.expectLineEnd();
      const decl = Object.assign({ name: name.text, value }, this.spot(name));
      this.program.consts.push(decl);
      return decl;
    }
    // i32 and f32 are an int and a float that Windows gets as 32 bits; narrow remembers which was written
    parseExternType() {
      const t = this.peek();
      this.narrow = "";
      if (t.kind === T.NAME && (t.text === "i32" || t.text === "f32")) {
        this.narrow = t.text;
        this.take();
        return t.text === "i32" ? TY.int : TY.float;
      }
      return this.parseType();
    }
    parseExtern() {
      this.take();
      const dll = this.expect(T.STRING, "extern needs the DLL's name in quotes.", "Like this: extern \"user32.dll\" func MessageBeep(kind: i32): i32");
      this.expect(T.FUNC, "extern needs func after the DLL's name.", "");
      const name = this.expectName("a function name");
      const fn = Object.assign({ name: name.text, dll: dll.value, inputs: [], ret: TY.nothing, body: [], typeParams: [] }, this.spot(name));
      this.parseInputs("", fn.inputs);
      if (this.is(T.COLON)) {
        this.take();
        fn.ret = this.parseExternType();
        fn.retNarrow = this.narrow;
      }
      this.expectLineEnd();
      this.program.functions.push(fn);
      return fn;
    }
    parseFunction() {
      const keyword = this.take();
      const name = this.expectName("a function name");
      const fn = Object.assign({ name: name.text, dll: "", inputs: [], ret: TY.nothing, body: [], typeParams: [], owner: null }, this.spot(name));
      if (this.is(T.LT)) fn.typeParams = this.parseTypeParams("Like this: func first<T>(items: [T]): T");
      if (this.is(T.DOT)) {
        this.take();
        const method = this.expectName("a method name");
        if (this.is(T.LT)) this.fail("A method can't have types of its own.", "Give its struct the types instead, like func Box<T>.get(): T");
        fn.owner = fn.typeParams.length === 0 ? { k: "named", name: name.text } : { k: "named", name: name.text, args: fn.typeParams.map((p) => ({ k: "named", name: p.name })) };
        fn.ownerSpot = this.spot(name);
        fn.methodName = method.text;
        fn.name = name.text + "." + method.text;
        Object.assign(fn, this.spot(method));
        fn.inputs.push(Object.assign({ name: "self", type: fn.owner }, this.spot(name)));
      }
      this.expect(T.LPAREN, "A function name needs ( after it.", "Like this: func " + name.text + "()");
      if (!this.is(T.RPAREN)) {
        for (;;) {
          const input = this.expectName("an input name");
          this.expect(T.COLON, "Inputs need a type.", "Like this: " + input.text + ": int");
          fn.inputs.push(Object.assign({ name: input.text, type: this.parseType() }, this.spot(input)));
          if (!this.is(T.COMMA)) break;
          this.take();
        }
      }
      this.expect(T.RPAREN, "The inputs need a closing ).", "");
      if (this.is(T.COLON)) {
        this.take();
        fn.ret = this.parseType();
      }
      this.expectLineEnd();
      fn.body = this.parseBlock(keyword, "func");
      if (this.is(T.CASE)) this.fail("A case can only go inside a match.", "");
      this.expect(T.ENDW, "This function needs an end.", "");
      this.expectLineEnd();
      this.program.functions.push(fn);
      return fn;
    }

    // Statements
    parseBlock(opener, openerName) {
      const block = [];
      this.deeper("code");
      this.skipNewlines();
      while (!this.is(T.ENDW) && !this.is(T.ELSE) && !this.is(T.ELIF) && !this.is(T.CASE) && !(this.is(T.CATCH) && openerName === "try")) {
        if (this.is(T.END)) this.failAt(opener.line, opener.column, opener.length, "This " + openerName + " never gets its end.", "Add a line with end to finish it.");
        const first = this.peek();
        const nestingHere = this.nesting;
        try {
          block.push(this.parseStatement());
        } catch (e) {
          if (!(e instanceof Stop)) throw e;
          if (this.is(T.END) || this.full()) throw e;
          this.nesting = nestingHere;
          this.recover(first);
        }
      }
      this.nesting--;
      return block;
    }
    skipRestOfLine() {
      if (this.is(T.ENDW) || this.is(T.ELSE) || this.is(T.ELIF) || this.is(T.CASE)) return;
      while (!this.is(T.NEWLINE) && !this.is(T.END)) this.take();
      this.skipNewlines();
    }
    recover(first) {
      this.skipRestOfLine();
      if (![T.IF, T.WHILE, T.FOR, T.MATCH, T.FUNC, T.TRY, T.CATCH].includes(first.kind)) return;
      for (;;) {
        this.parseBlock(first, "block");
        if (this.is(T.ENDW)) {
          this.take();
          this.skipRestOfLine();
          return;
        }
        this.take();
        this.skipRestOfLine();
      }
    }
    stmt(k, t, more) {
      return Object.assign({ k, line: t.line, column: t.column, length: t.length, file: this.file }, more);
    }
    parseStatement() {
      const kind = this.peek().kind;
      if (kind === T.VAR) return this.parseVar();
      if (kind === T.IF) return this.parseIf();
      if (kind === T.WHILE) return this.parseLoop("while");
      if (kind === T.FOR) return this.parseLoop("for");
      if (kind === T.MATCH) return this.parseMatch();
      if (kind === T.TRY) return this.parseTry();
      if (kind === T.CATCH) this.fail("A catch can only go inside a try.", "Like this: try, then what to do, then catch problem, then what to do if it goes wrong, then end");
      if (kind === T.BREAK || kind === T.CONTINUE) {
        const word = this.take();
        this.expectLineEnd();
        return this.stmt(kind === T.BREAK ? "break" : "continue", word, {});
      }
      if (kind === T.RETURN) {
        const word = this.take();
        const s = this.stmt("return", word, { value: null });
        if (!this.is(T.NEWLINE)) s.value = this.parseExpression();
        this.expectLineEnd();
        return s;
      }
      if (kind === T.PRINT) {
        const word = this.take();
        this.expect(T.LPAREN, "print needs ( after it.", "Like this: print(42)");
        if (this.is(T.RPAREN)) this.fail("print needs one value.", "Like this: print(42)");
        const value = this.parseExpression();
        if (this.is(T.COMMA)) this.fail("print takes one value at a time.", "Use one print for each value.");
        this.expect(T.RPAREN, "print needs a closing ).", "");
        this.expectLineEnd();
        return this.stmt("print", word, { value });
      }
      if (kind === T.NAME) return this.parseNameStatement();
      if (kind === T.USE) this.fail("use can only go at the top level of a file, outside functions.", "");
      if (kind === T.FUNC) return this.parseNestedFunction();
      this.fail("A statement can't start with this.", "");
    }
    parseVar() {
      const keyword = this.take();
      const name = this.expectName("a variable name");
      const s = this.stmt("var", keyword, { name: name.text, nameSpot: this.spot(name), declared: null });
      if (this.is(T.COLON)) {
        this.take();
        s.declared = this.parseType();
      }
      this.expect(T.ASSIGN, "A variable always needs a value.", "Like this: var " + name.text + " = 0");
      s.value = this.parseExpression();
      this.expectLineEnd();
      return s;
    }
    parseIf() {
      const keyword = this.take();
      const s = this.stmt("if", keyword, { cond: this.parseExpression(), elifs: [], other: null });
      this.expectLineEnd();
      s.body = this.parseBlock(keyword, "if");
      while (this.is(T.ELIF)) {
        this.take();
        const cond = this.parseExpression();
        this.expectLineEnd();
        s.elifs.push({ cond, body: this.parseBlock(keyword, "if") });
      }
      if (this.is(T.ELSE)) {
        this.take();
        this.expectLineEnd();
        s.other = this.parseBlock(keyword, "if");
        if (this.is(T.ELSE)) this.fail("An if can only have one else.", "");
        if (this.is(T.ELIF)) this.fail("An elif must go before the else.", "");
      }
      if (this.is(T.CASE)) this.fail("A case can only go inside a match, and this if needs its end first.", "");
      this.expect(T.ENDW, "This if needs an end.", "");
      this.expectLineEnd();
      return s;
    }
    parseLoop(word) {
      const keyword = this.take();
      const s = this.stmt(word, keyword, {});
      if (word === "while") s.cond = this.parseExpression();
      else {
        const name = this.expectName("a variable name");
        s.name = name.text;
        s.nameSpot = this.spot(name);
        this.expect(T.IN, "A for loop needs in after its variable.", "Like this: for i in 0..10");
        s.value = this.parseExpression();
        s.rangeEnd = null;
        if (this.is(T.DOTDOT)) {
          this.take();
          s.rangeEnd = this.parseExpression();
        }
      }
      this.expectLineEnd();
      s.body = this.parseBlock(keyword, word);
      if (this.is(T.ELSE)) this.fail("A " + word + " can't have an else.", "");
      if (this.is(T.ELIF)) this.fail("A " + word + " can't have an elif.", "");
      if (this.is(T.CASE)) this.fail("A case can only go inside a match.", "");
      this.expect(T.ENDW, "This " + word + " needs an end.", "");
      this.expectLineEnd();
      return s;
    }
    parseMatch() {
      const keyword = this.take();
      const s = this.stmt("match", keyword, { value: this.parseExpression(), cases: [], other: null });
      this.expectLineEnd();
      while (this.is(T.CASE)) {
        this.take();
        const value = this.parseExpression();
        this.expectLineEnd();
        s.cases.push({ value, body: this.parseBlock(keyword, "match") });
      }
      if (this.is(T.ELSE)) {
        this.take();
        this.expectLineEnd();
        s.other = this.parseBlock(keyword, "match");
        if (this.is(T.CASE)) this.fail("A case must go before the else.", "");
      }
      if (this.is(T.END)) this.failAt(keyword.line, keyword.column, keyword.length, "This match never gets its end.", "Add a line with end to finish it.");
      this.expect(T.ENDW, "A match can only hold case and else lines here.", "Like this: case Mood.CALM");
      this.expectLineEnd();
      return s;
    }
    parseTry() {
      const keyword = this.take();
      const s = this.stmt("try", keyword, { name: "" });
      this.expectLineEnd();
      s.body = this.parseBlock(keyword, "try");
      if (this.is(T.ELSE)) this.fail("A try can't have an else.", "Use catch for what to do when something goes wrong.");
      if (this.is(T.ELIF)) this.fail("A try can't have an elif.", "");
      if (this.is(T.CASE)) this.fail("A case can only go inside a match.", "");
      this.expect(T.CATCH, "This try needs a catch, saying what to do when something goes wrong.", "Like this: catch problem");
      if (this.is(T.NAME)) {
        const name = this.take();
        s.name = name.text;
        s.nameSpot = this.spot(name);
      }
      this.expectLineEnd();
      s.other = this.parseBlock(keyword, "catch");
      if (this.is(T.ELSE)) this.fail("A try can't have an else.", "");
      if (this.is(T.ELIF)) this.fail("A try can't have an elif.", "");
      if (this.is(T.CASE)) this.fail("A case can only go inside a match.", "");
      this.expect(T.ENDW, "This try needs an end.", "");
      this.expectLineEnd();
      return s;
    }
    parseNameStatement() {
      const name = this.peek();
      const first = this.parsePostfix();
      if (this.is(T.PERCENT) && this.tokens[this.at + 1].kind === T.ASSIGN) this.failAt(name.line, name.column, name.length, "Jamo doesn't have %=.", "Write it out: " + name.text + " = " + name.text + " % 2");
      const kind = this.peek().kind;
      if (kind === T.ASSIGN || ASSIGN_OP[kind]) {
        if (first.k !== "name" && first.k !== "index" && first.k !== "field") this.failAt(first.line, first.column, first.length, "Only a variable, a field or an item can be set.", "");
        this.take();
        const s = this.stmt("assign", name, { op: ASSIGN_OP[kind] || "" });
        if (first.k === "name") {
          s.name = first.name;
          s.nameSpot = { line: first.line, column: first.column, length: first.length, file: this.file };
          s.target = null;
        } else s.target = first;
        s.value = this.parseExpression();
        this.expectLineEnd();
        return s;
      }
      if (first.k === "call" || first.k === "mcall") {
        this.expectLineEnd();
        return this.stmt("call", name, { value: first });
      }
      if (first.k === "name") this.failAt(name.line, name.column, name.length, "This line doesn't do anything.", "A statement can set a variable, like " + name.text + " = 1, or call a function, like " + name.text + "().");
      this.failAt(first.line, first.column, first.length, "This line doesn't do anything.", "");
    }
    parseNestedFunction() {
      const keyword = this.take();
      const name = this.expectName("a function name");
      const value = this.expr("lambda", keyword, { name: name.text });
      this.parseLambdaInputs(value);
      if (this.is(T.ARROW)) {
        this.take();
        value.body = this.parseExpression();
        value.depth = value.body.depth + 1;
      } else {
        if (!this.is(T.NEWLINE)) this.fail("A function inside a function needs => and what it gives back, or lines of its own with end after them.", "Like this: func double(x: int): int => x * 2");
        this.parseLambdaBlock(value, keyword);
      }
      this.expectLineEnd();
      return this.stmt("var", keyword, { name: name.text, nameSpot: this.spot(name), declared: null, value });
    }

    // Expressions
    parseExpression() {
      this.deeper("expression");
      const value = this.parseBinaryLevel(0);
      this.nesting--;
      return value;
    }
    parseBinaryLevel(level) {
      // or, and, not, equality, comparison, sum, product
      if (level === 2) return this.parseNot();
      if (level === 7) return this.parseUnary();
      let left = this.parseBinaryLevel(level + 1);
      for (;;) {
        const kind = this.peek().kind;
        let op = null;
        if (level === 0 && kind === T.OR) op = "or";
        else if (level === 1 && kind === T.AND) op = "and";
        else if (level === 3 && (kind === T.EQ || kind === T.NE)) op = OP[kind];
        else if (level === 4 && (kind === T.LT || kind === T.GT || kind === T.LE || kind === T.GE)) op = OP[kind];
        else if (level === 5 && (kind === T.PLUS || kind === T.MINUS)) op = OP[kind];
        else if (level === 6 && (kind === T.STAR || kind === T.SLASH || kind === T.PERCENT)) op = OP[kind];
        if (op === null) return left;
        this.take();
        const right = this.parseBinaryLevel(level + 1);
        left = this.makeBinary(op, left, right);
      }
    }
    makeBinary(op, a, b) {
      const depth = Math.max(a.depth, b.depth) + 1;
      if (depth > TALLEST) this.failAt(a.line, a.column, a.length, "This expression is too long.", "Split it across a few variables.");
      return { k: "bin", op, left: a, right: b, line: a.line, column: a.column, length: lengthTo(a.line, a.column, a.length, b.line, b.column, b.length), file: this.file, depth, type: null };
    }
    parseNot() {
      if (!this.is(T.NOT)) return this.parseBinaryLevel(3);
      const word = this.take();
      this.deeper("expression");
      const inner = this.parseNot();
      this.nesting--;
      return { k: "not", left: inner, line: word.line, column: word.column, length: lengthTo(word.line, word.column, word.length, inner.line, inner.column, inner.length), file: this.file, depth: inner.depth + 1, type: null };
    }
    parseUnary() {
      if (!this.is(T.MINUS)) return this.parsePostfix();
      const minus = this.take();
      this.deeper("expression");
      const inner = this.parseUnary();
      this.nesting--;
      return { k: "neg", left: inner, line: minus.line, column: minus.column, length: lengthTo(minus.line, minus.column, minus.length, inner.line, inner.column, inner.length), file: this.file, depth: inner.depth + 1, type: null };
    }
    tooTall(e, v) {
      if (e.depth > TALLEST) this.failAt(v.line, v.column, v.length, "This expression is too long.", "Split it across a few variables.");
    }
    parsePostfix() {
      let value = this.parsePrimary();
      while (this.is(T.LBRACKET) || this.is(T.DOT) || this.is(T.LPAREN)) {
        if (this.is(T.DOT)) {
          this.take();
          const name = this.expect(T.NAME, "This needs a name after its dot.", "");
          const e = { k: "field", name: name.text, left: value, line: value.line, column: value.column, length: value.length, file: this.file, depth: value.depth + 1, type: null, nameSpot: this.spot(name) };
          if (this.is(T.LPAREN)) {
            e.k = "mcall";
            this.parseCall(e);
            e.depth = Math.max(e.depth, value.depth + 1);
          } else e.length = lengthTo(e.line, e.column, e.length, name.line, name.column, name.length);
          this.tooTall(e, value);
          value = e;
          continue;
        }
        if (this.is(T.LPAREN)) {
          const e = { k: "cvalue", left: value, line: value.line, column: value.column, length: value.length, file: this.file, depth: value.depth + 1, type: null, name: "" };
          this.parseCall(e);
          this.tooTall(e, value);
          value = e;
          continue;
        }
        this.take();
        const right = this.parseExpression();
        const closing = this.expect(T.RBRACKET, "This needs a closing ].", "");
        const e = { k: "index", left: value, right, line: value.line, column: value.column, length: lengthTo(value.line, value.column, value.length, closing.line, closing.column, closing.length), file: this.file, depth: Math.max(value.depth, right.depth) + 1, type: null };
        this.tooTall(e, value);
        value = e;
      }
      return value;
    }
    parseCall(e) {
      this.take();
      e.args = [];
      if (!this.is(T.RPAREN)) {
        for (;;) {
          e.args.push(this.parseExpression());
          if (!this.is(T.COMMA)) break;
          this.take();
        }
      }
      const closing = this.expect(T.RPAREN, "This call needs a closing ).", "");
      e.length = lengthTo(e.line, e.column, e.length, closing.line, closing.column, closing.length);
      for (const a of e.args) e.depth = Math.max(e.depth, a.depth + 1);
      return e;
    }
    parseStructLiteral(e) {
      this.take();
      e.k = "struct";
      e.fields = [];
      while (!this.is(T.RBRACE)) {
        const field = this.expectName("a field name, like health: 3");
        this.expect(T.COLON, "A field needs : before its value.", "Like this: " + field.text + ": 3");
        e.fields.push(Object.assign({ name: field.text, value: this.parseExpression() }, this.spot(field)));
        if (!this.is(T.COMMA)) break;
        this.take();
      }
      const closing = this.expect(T.RBRACE, "This struct needs a closing }.", "");
      e.length = lengthTo(e.line, e.column, e.length, closing.line, closing.column, closing.length);
      for (const f of e.fields) e.depth = Math.max(e.depth, f.value.depth + 1);
      return e;
    }
    parseLambdaInputs(e) {
      e.params = [];
      e.declaredRet = undefined;
      this.expect(T.LPAREN, "A function written in place needs ( ) with its inputs.", "Like this: func(x: int): int => x * 2");
      if (!this.is(T.RPAREN)) {
        for (;;) {
          const name = this.expectName("an input name");
          this.expect(T.COLON, "Each input needs a type.", "Like this: func(x: int): int => x * 2");
          e.params.push(Object.assign({ name: name.text, type: this.parseType() }, this.spot(name)));
          if (!this.is(T.COMMA)) break;
          this.take();
        }
      }
      this.expect(T.RPAREN, "These inputs need a closing ).", "");
      if (this.is(T.COLON)) {
        this.take();
        e.declaredRet = this.parseType();
      }
    }
    parseLambdaBlock(e, opener) {
      this.expectLineEnd();
      e.block = this.parseBlock(opener, "func");
      this.expect(T.ENDW, "This function needs an end.", "");
    }
    parsePrimary() {
      const t = this.peek();
      const e = this.expr("num", t, {});
      switch (t.kind) {
        case T.NUMBER:
          this.take();
          e.value = t.number;
          return e;
        case T.FLOAT:
          this.take();
          e.k = "float";
          e.value = t.real;
          return e;
        case T.TRUE:
        case T.FALSE:
          this.take();
          e.k = "bool";
          e.value = t.kind === T.TRUE;
          return e;
        case T.STRING:
          this.take();
          e.k = "str";
          e.value = t.value;
          return e;
        case T.LBRACKET: {
          this.take();
          e.k = "array";
          e.items = [];
          while (!this.is(T.RBRACKET)) {
            e.items.push(this.parseExpression());
            if (!this.is(T.COMMA)) break;
            this.take();
          }
          const closing = this.expect(T.RBRACKET, "This array needs a closing ].", "");
          e.length = lengthTo(e.line, e.column, e.length, closing.line, closing.column, closing.length);
          for (const i of e.items) e.depth = Math.max(e.depth, i.depth + 1);
          return e;
        }
        case T.FUNC: {
          this.take();
          e.k = "lambda";
          e.name = "";
          this.parseLambdaInputs(e);
          if (this.is(T.NEWLINE)) {
            this.parseLambdaBlock(e, t);
            return e;
          }
          this.expect(T.ARROW, "A function written in place needs => before what it gives back.", "Like this: func(x: int): int => x * 2");
          e.body = this.parseExpression();
          e.depth = e.body.depth + 1;
          return e;
        }
        case T.FSTART: {
          this.take();
          e.k = "fstr";
          e.parts = [];
          while (!this.is(T.FEND)) {
            if (this.is(T.FTEXT)) {
              const part = this.take();
              e.parts.push(this.expr("str", part, { value: part.value }));
            } else {
              this.expect(T.LBRACE, "This f-string has something unexpected here.", "");
              e.parts.push(this.parseExpression());
              this.expect(T.RBRACE, "This { needs a closing }.", "");
            }
          }
          const closing = this.take();
          e.length = lengthTo(e.line, e.column, e.length, closing.line, closing.column, closing.length);
          for (const p of e.parts) e.depth = Math.max(e.depth, p.depth + 1);
          return e;
        }
        case T.NOT:
          this.fail("not can't go here without parentheses.", "Like this: x == (not y)");
          break;
        case T.RBRACE:
          this.fail("This { } is empty.", "Put a value inside, like {score}.");
          break;
        case T.STRINGW:
          return this.parseBuiltin(e, "convert", TY.string);
        case T.INT:
          return this.parseBuiltin(e, "convert", TY.int);
        case T.FLOATW:
          return this.parseBuiltin(e, "convert", TY.float);
        case T.LEN:
          return this.parseBuiltin(e, "len", null);
        case T.NAME: {
          this.take();
          e.name = t.text;
          e.typeArgs = [];
          if (this.is(T.LT) && this.looksLikeTypeArgs()) {
            e.typeArgs = this.parseTypeArgs();
            if (this.is(T.LPAREN)) {
              e.k = "call";
              return this.parseCall(e);
            }
            return this.parseStructLiteral(e);
          }
          if (this.is(T.LPAREN)) {
            e.k = "call";
            return this.parseCall(e);
          }
          if (this.is(T.LBRACE)) return this.parseStructLiteral(e);
          e.k = "name";
          return e;
        }
        case T.LPAREN: {
          this.take();
          const inner = this.parseExpression();
          const closing = this.expect(T.RPAREN, "This needs a closing ).", "");
          inner.line = t.line;
          inner.column = t.column;
          inner.length = lengthTo(t.line, t.column, t.length, closing.line, closing.column, closing.length);
          return inner;
        }
        case T.PRINT:
          this.fail("print doesn't give back a value, so it can only be its own statement.", "");
          break;
        case T.NEWLINE:
        case T.ENDW:
        case T.END:
          this.fail("This line stops before it's finished. It needs a value here.", "");
          break;
        default:
          this.fail("This needs a value here, like a number, a name or a function call.", "");
      }
    }
    parseBuiltin(e, kind, to) {
      const word = this.take().text;
      e.k = kind;
      e.to = to;
      this.expect(T.LPAREN, word + " needs ( after it.", "Like this: " + word + "(x)");
      if (this.is(T.RPAREN)) this.fail(word + " needs one value.", "Like this: " + word + "(x)");
      e.left = this.parseExpression();
      if (this.is(T.COMMA)) this.fail(word + " takes one value.", "");
      const closing = this.expect(T.RPAREN, word + " needs a closing ).", "");
      e.length = lengthTo(e.line, e.column, e.length, closing.line, closing.column, closing.length);
      e.depth = e.left.depth + 1;
      return e;
    }
  }

  function parseFile(program, errors, name, text) {
    const file = errors.addFile(name, text);
    const lexed = lex(text);
    const found = lexed.errors.slice();
    if (found.length === 0) new Parser(lexed.tokens, found, program, file).parse();
    for (const e of found) errors.add(e.line, e.column, e.length, file, e.words, e.hint);
    return file;
  }

  function newProgram() {
    return { functions: [], structs: [], enums: [], consts: [], globals: [], uses: [], privates: [], fileNames: [], setupOrder: [] };
  }

  Object.assign(J, { toBytes, fromBytes, Errors, lex, T, TY, parseFile, newProgram });
})();
