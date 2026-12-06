// The playground page: the editor, live checking, running in a worker, examples and share links.
"use strict";
(function () {
  const FILE = "main.jamo";
  const SAVE_CODE = "jamo-playground-code";
  const SAVE_INPUT = "jamo-playground-input";
  const INDENT = "    ";
  const CHECK_DELAY_MS = 300;

  const $ = (id) => document.getElementById(id);
  const source = $("source"), highlight = $("highlight"), gutter = $("gutter"), output = $("output"), stdin = $("stdin");
  const runButton = $("run"), stopButton = $("stop"), status = $("status"), check = $("check"), examples = $("examples");

  // --- Highlighting, with problems marked where they are ---

  const KEYWORDS = new Set(["func", "end", "var", "if", "elif", "else", "while", "for", "in", "break", "continue", "return", "and", "or", "not", "struct", "enum", "const", "match", "case", "use", "try", "catch", "extern", "private", "interface", "as"]);
  const TYPES = new Set(["int", "float", "bool", "string"]);
  const TOKEN = /(#.*)|(f?"(?:[^"\\]|\\.)*"?)|(\d+(?:\.\d+)?)|([A-Za-z_]\w*)|(\s+)|([^])/g;
  let problems = [];

  function classOf(match, line, end) {
    if (match[1]) return "c";
    if (match[2]) return "s";
    if (match[3]) return "n";
    if (match[4]) {
      const word = match[4];
      if (word === "true" || word === "false") return "n";
      if (line[end] === "(" && word !== "func") return "f";
      if (KEYWORDS.has(word) || word === "print" || word === "len") return "k";
      if (TYPES.has(word) || /^[A-Z][a-z0-9_]*[a-z]/.test(word)) return "t";
    }
    return "";
  }
  const escapeHtml = (text) => text.replace(/[&<>]/g, (c) => (c === "&" ? "&amp;" : c === "<" ? "&lt;" : "&gt;"));
  // Problems count columns in UTF-8 bytes, like jamo.exe, so they're turned into places in the JS string
  function charAt(line, byteColumn) {
    let bytes = 0;
    for (let i = 0; i < line.length; i++) {
      if (bytes >= byteColumn) return i;
      const code = line.codePointAt(i);
      bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
      if (code >= 0x10000) i++;
    }
    return line.length;
  }
  function renderLine(line, marks) {
    const classes = new Array(line.length).fill("");
    TOKEN.lastIndex = 0;
    let match;
    while ((match = TOKEN.exec(line)) !== null) {
      const end = match.index + match[0].length;
      const cls = classOf(match, line, end);
      for (let i = match.index; i < end; i++) classes[i] = cls;
    }
    const squiggles = new Array(line.length).fill("");
    for (const p of marks) {
      const from = charAt(line, p.column);
      let to = charAt(line, p.column + Math.max(1, p.length));
      if (to <= from) to = from + 1;
      for (let i = from; i < Math.min(to, line.length); i++) if (squiggles[i] !== "error") squiggles[i] = p.kind;
    }
    let html = "";
    let i = 0;
    while (i < line.length) {
      let j = i + 1;
      while (j < line.length && classes[j] === classes[i] && squiggles[j] === squiggles[i]) j++;
      const cls = [classes[i], squiggles[i] ? "squiggle " + squiggles[i] : ""].filter(Boolean).join(" ");
      const text = escapeHtml(line.slice(i, j));
      html += cls ? '<span class="' + cls + '">' + text + "</span>" : text;
      i = j;
    }
    const lineHasError = marks.some((p) => p.kind === "error");
    // A problem past the line's end, like a missing end, still gets a mark
    if (marks.length > 0 && marks.every((p) => charAt(line, p.column) >= line.length)) html += '<span class="squiggle ' + marks[0].kind + '"> </span>';
    return lineHasError ? '<span class="problem-line">' + (html || " ") + "</span>" : html;
  }
  function render() {
    const lines = source.value.split("\n");
    const byLine = new Map();
    for (const p of problems) {
      if (!byLine.has(p.line)) byLine.set(p.line, []);
      byLine.get(p.line).push(p);
    }
    highlight.innerHTML = lines.map((line, i) => renderLine(line, byLine.get(i + 1) || [])).join("\n") + "\n ";
    let numbers = "";
    for (let i = 1; i <= lines.length; i++) {
      const here = byLine.get(i);
      const bad = here && here.some((p) => p.kind === "error");
      const title = here ? ' title="' + escapeHtml(here.map((p) => p.words).join("\n")).replace(/"/g, "&quot;") + '"' : "";
      numbers += "<div" + (bad ? ' class="bad"' : "") + title + ">" + i + "</div>";
    }
    gutter.innerHTML = numbers;
    syncScroll();
  }
  function syncScroll() {
    highlight.style.transform = "translate(" + -source.scrollLeft + "px, " + -source.scrollTop + "px)";
    gutter.scrollTop = source.scrollTop;
  }

  // --- Live checking ---

  let checkTimer = 0;
  function liveCheck() {
    let result;
    try {
      result = JamoLang.compile(source.value, FILE, true, { windows: true });
    } catch (e) {
      problems = [];
      check.textContent = "";
      render();
      return;
    }
    // Only the main file is in the editor; a library's mistakes still show when it runs
    problems = result.problems.filter((p) => !p.file);
    const errors = problems.filter((p) => p.kind === "error");
    const warnings = problems.length - errors.length;
    check.className = "check" + (errors.length ? " bad" : "");
    if (errors.length) check.textContent = errors.length + (errors.length === 1 ? " mistake" : " mistakes") + ", first on line " + errors[0].line;
    else if (warnings) check.textContent = warnings + (warnings === 1 ? " warning" : " warnings");
    else check.textContent = "No mistakes";
    render();
  }
  function changed() {
    render();
    clearTimeout(checkTimer);
    checkTimer = setTimeout(liveCheck, CHECK_DELAY_MS);
    save();
  }

  // --- Editing keys ---

  // Replaces the selection through the browser's own editing, so Ctrl+Z still works
  // insertText slows down a lot with long text (over a second for 2000 characters), so long changes skip undo
  const MOST_UNDOABLE = 500;
  function replaceSelection(text) {
    source.focus();
    if (text.length > MOST_UNDOABLE || !document.execCommand("insertText", false, text)) {
      source.setRangeText(text, source.selectionStart, source.selectionEnd, "end");
      source.dispatchEvent(new Event("input"));
    }
  }
  function lineStartOf(at) {
    return source.value.lastIndexOf("\n", at - 1) + 1;
  }
  function changeLines(change) {
    const value = source.value;
    const start = lineStartOf(source.selectionStart);
    let end = source.selectionEnd;
    if (end > start && value[end - 1] === "\n") end--;
    const endOfLine = value.indexOf("\n", end);
    const stop = endOfLine < 0 ? value.length : endOfLine;
    const lines = value.slice(start, stop).split("\n");
    const changedText = change(lines).join("\n");
    source.setSelectionRange(start, stop);
    replaceSelection(changedText);
    source.setSelectionRange(start, start + changedText.length);
  }
  const OPENS_BLOCK = /^\s*(func|if|elif|else|while|for|match|case|try|catch|struct|enum|interface)\b/;
  source.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      run();
      return;
    }
    if (e.key === "Tab" && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      const multi = source.value.slice(source.selectionStart, source.selectionEnd).includes("\n");
      if (e.shiftKey) changeLines((lines) => lines.map((l) => l.replace(/^ {1,4}/, "")));
      else if (multi) changeLines((lines) => lines.map((l) => (l.trim() ? INDENT + l : l)));
      else {
        const column = source.selectionStart - lineStartOf(source.selectionStart);
        replaceSelection(" ".repeat(4 - (column % 4)));
      }
      return;
    }
    if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const start = lineStartOf(source.selectionStart);
      const before = source.value.slice(start, source.selectionStart);
      let indent = before.match(/^ */)[0];
      const code = before.replace(/#.*$/, "");
      if (OPENS_BLOCK.test(code) && !code.includes("=>")) indent += INDENT;
      e.preventDefault();
      replaceSelection("\n" + indent);
      return;
    }
    if (e.key === "Backspace" && source.selectionStart === source.selectionEnd) {
      const start = lineStartOf(source.selectionStart);
      const before = source.value.slice(start, source.selectionStart);
      if (before.length > 0 && /^ +$/.test(before)) {
        e.preventDefault();
        const remove = before.length % 4 === 0 ? 4 : before.length % 4;
        source.setSelectionRange(source.selectionStart - remove, source.selectionStart);
        replaceSelection("");
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === "/") {
      e.preventDefault();
      changeLines((lines) => {
        const all = lines.filter((l) => l.trim()).every((l) => /^\s*#/.test(l));
        return lines.map((l) => (!l.trim() ? l : all ? l.replace(/^(\s*)# ?/, "$1") : l.replace(/^(\s*)/, "$1# ")));
      });
    }
  });
  source.addEventListener("input", changed);
  source.addEventListener("scroll", syncScroll);
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && e.target !== source) {
      e.preventDefault();
      run();
    } else if (e.key === "Escape" && worker) stop("Stopped.");
  });

  function goToLine(line) {
    const lines = source.value.split("\n");
    let at = 0;
    for (let i = 0; i < line - 1 && i < lines.length; i++) at += lines[i].length + 1;
    const lineText = lines[line - 1] || "";
    source.focus();
    source.setSelectionRange(at + (lineText.length - lineText.trimStart().length), at + lineText.length);
    const lineHeight = 22;
    const target = (line - 1) * lineHeight - source.clientHeight / 3;
    source.scrollTop = Math.max(0, target);
    syncScroll();
  }

  // --- Output ---

  function nearBottom() {
    return output.scrollHeight - output.scrollTop - output.clientHeight < 40;
  }
  // Terminal codes, like term.jamo's colors: ESC [ numbers letter. A code cut in two between chunks waits for its end
  const ESCAPE = /\x1b\[([0-9;]*)([A-Za-z])/g;
  const COLORS = ["#4a4452", "#ff6b8b", "#7fe0a0", "#f5d07a", "#7fb4ff", "#e39bff", "#6fe0e8", "#e6e0ea"];
  const BRIGHT = ["#8d8595", "#ff9bb2", "#a6f0c0", "#fbe3a6", "#a9cdff", "#efc0ff", "#a3f0f5", "#ffffff"];
  let style = {};
  let heldCode = "";
  function cube(n) {
    if (n < 16) return (n < 8 ? COLORS : BRIGHT)[n % 8];
    if (n >= 232) {
      const v = 8 + (n - 232) * 10;
      return "rgb(" + v + "," + v + "," + v + ")";
    }
    const k = n - 16;
    const level = (x) => (x === 0 ? 0 : 55 + x * 40);
    return "rgb(" + level(Math.floor(k / 36)) + "," + level(Math.floor(k / 6) % 6) + "," + level(k % 6) + ")";
  }
  function applyCode(numbers) {
    const list = numbers === "" ? [0] : numbers.split(";").map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      if (n === 0) style = {};
      else if (n === 1) style.bold = true;
      else if (n === 2) style.dim = true;
      else if (n === 3) style.italic = true;
      else if (n === 4) style.underline = true;
      else if (n === 7) style.inverse = true;
      else if (n === 22) style.bold = style.dim = false;
      else if (n === 23) style.italic = false;
      else if (n === 24) style.underline = false;
      else if (n === 27) style.inverse = false;
      else if (n >= 30 && n <= 37) style.fg = COLORS[n - 30];
      else if (n >= 90 && n <= 97) style.fg = BRIGHT[n - 90];
      else if (n === 39) style.fg = null;
      else if (n >= 40 && n <= 47) style.bg = COLORS[n - 40];
      else if (n >= 100 && n <= 107) style.bg = BRIGHT[n - 100];
      else if (n === 49) style.bg = null;
      else if ((n === 38 || n === 48) && list[i + 1] === 5) {
        style[n === 38 ? "fg" : "bg"] = cube(list[i + 2] || 0);
        i += 2;
      } else if ((n === 38 || n === 48) && list[i + 1] === 2) {
        style[n === 38 ? "fg" : "bg"] = "rgb(" + (list[i + 2] || 0) + "," + (list[i + 3] || 0) + "," + (list[i + 4] || 0) + ")";
        i += 4;
      }
    }
  }
  function styledSpan(text) {
    const span = document.createElement("span");
    span.textContent = text;
    let fg = style.fg, bg = style.bg;
    if (style.inverse) [fg, bg] = [bg || "#14101a", fg || "#e6e0ea"];
    if (fg) span.style.color = fg;
    if (bg) span.style.background = bg;
    if (style.bold) span.style.fontWeight = "700";
    if (style.dim) span.style.opacity = ".65";
    if (style.italic) span.style.fontStyle = "italic";
    if (style.underline) span.style.textDecoration = "underline";
    return span;
  }
  // Printed text, with colors, and ESC [2J (clear_screen) wiping the output, so animations work
  function appendPrinted(text) {
    text = heldCode + text;
    heldCode = "";
    const cut = text.lastIndexOf("\x1b");
    if (cut >= 0 && !/^\x1b\[[0-9;]*[A-Za-z]/.test(text.slice(cut)) && text.length - cut < 32) {
      heldCode = text.slice(cut);
      text = text.slice(0, cut);
    }
    if (!text) return;
    const stick = nearBottom();
    const placeholder = output.querySelector(".placeholder");
    if (placeholder) placeholder.remove();
    const pieces = document.createDocumentFragment();
    let at = 0;
    let match;
    const plain = !style.fg && !style.bg && !style.bold && !style.dim && !style.italic && !style.underline && !style.inverse;
    const addText = (t) => {
      if (!t) return;
      const isPlain = !style.fg && !style.bg && !style.bold && !style.dim && !style.italic && !style.underline && !style.inverse;
      pieces.appendChild(isPlain ? document.createTextNode(t) : styledSpan(t));
    };
    ESCAPE.lastIndex = 0;
    if (plain && text.indexOf("\x1b") < 0) addText(text);
    else {
      while ((match = ESCAPE.exec(text)) !== null) {
        addText(text.slice(at, match.index));
        at = match.index + match[0].length;
        if (match[2] === "m") applyCode(match[1]);
        else if (match[2] === "J" && (match[1] === "2" || match[1] === "3")) {
          output.textContent = "";
          pieces.textContent = "";
        }
      }
      addText(text.slice(at).replace(/\x1b/g, ""));
    }
    output.appendChild(pieces);
    if (stick) output.scrollTop = output.scrollHeight;
  }
  function append(text, cls) {
    if (!text) return;
    if (!cls) return appendPrinted(text);
    const stick = nearBottom();
    const placeholder = output.querySelector(".placeholder");
    if (placeholder) placeholder.remove();
    const span = document.createElement("span");
    if (cls) span.className = cls;
    if (cls === "err" || cls === "warn") {
      // "main.jamo line 9" becomes a button that jumps to line 9
      const parts = text.split(/(main\.jamo line \d+)/);
      for (const part of parts) {
        const m = /^main\.jamo line (\d+)$/.exec(part);
        if (m) {
          const b = document.createElement("button");
          b.className = "at";
          b.textContent = part;
          b.title = "Go to line " + m[1];
          b.addEventListener("click", () => goToLine(parseInt(m[1], 10)));
          span.appendChild(b);
        } else span.appendChild(document.createTextNode(part));
      }
    } else span.textContent = text;
    output.appendChild(span);
    if (stick) output.scrollTop = output.scrollHeight;
  }
  function clearOutput() {
    output.textContent = "";
    style = {};
    heldCode = "";
  }


  // --- The program's window: a canvas the worker draws on, and keys, the mouse, sound and gamepads for it ---

  const game = $("game"), stage = $("stage"), gameTitle = $("game-title");
  let canvas = null;
  let windowSize = [0, 0];
  let audio = null, audioGain = null, audioNext = 0, audioVolume = 1;
  let padsSent = "";
  let padTimer = 0;

  // Windows' key numbers, by the browser's names for the keys
  const KEY_CODES = { Space: 32, Enter: 13, NumpadEnter: 13, Escape: 27, Tab: 9, Backspace: 8, Delete: 46, Home: 36, End: 35, Insert: 45, PageUp: 33, PageDown: 34,
    ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, ShiftLeft: 16, ShiftRight: 16, ControlLeft: 17, ControlRight: 17, AltLeft: 18, AltRight: 18,
    Minus: 189, Equal: 187, BracketLeft: 219, BracketRight: 221, Backslash: 220, Semicolon: 186, Quote: 222, Comma: 188, Period: 190, Slash: 191, Backquote: 192 };
  function keyCode(e) {
    if (/^Key[A-Z]$/.test(e.code)) return e.code.charCodeAt(3);
    if (/^Digit[0-9]$/.test(e.code)) return e.code.charCodeAt(5);
    if (/^Numpad[0-9]$/.test(e.code)) return 96 + Number(e.code[6]);
    if (/^F([1-9]|1[0-2])$/.test(e.code)) return 111 + Number(e.code.slice(1));
    return KEY_CODES[e.code] || e.keyCode || 0;
  }
  function send(events) {
    if (worker && canvas) worker.postMessage({ type: "events", events });
  }
  // A window message's mouse place: x in the low 16 bits and y in the high ones
  function mousePlace(e) {
    const box = canvas.getBoundingClientRect();
    const x = Math.round(((e.clientX - box.left) * windowSize[0]) / Math.max(1, box.width));
    const y = Math.round(((e.clientY - box.top) * windowSize[1]) / Math.max(1, box.height));
    return ((x & 0xffff) | ((y & 0xffff) << 16)) >>> 0;
  }
  const BUTTON_DOWN = [513, 519, 516], BUTTON_UP = [514, 520, 517];
  function newCanvas() {
    stage.textContent = "";
    canvas = document.createElement("canvas");
    canvas.tabIndex = 0;
    canvas.setAttribute("aria-label", "The program's window. Click it to use the keyboard and mouse there.");
    stage.appendChild(canvas);
    const c = canvas;
    c.addEventListener("keydown", (e) => {
      if (e.ctrlKey && e.key === "Enter") return;
      e.preventDefault();
      const events = [[256, keyCode(e), 1]];
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) events.push([258, e.key.charCodeAt(0), 1]);
      send(events);
    });
    c.addEventListener("keyup", (e) => {
      e.preventDefault();
      send([[257, keyCode(e), 0]]);
    });
    c.addEventListener("pointermove", (e) => send([[512, 0, mousePlace(e)]]));
    c.addEventListener("pointerdown", (e) => {
      c.focus();
      if (BUTTON_DOWN[e.button] === undefined) return;
      c.setPointerCapture(e.pointerId);
      send([[BUTTON_DOWN[e.button], 0, mousePlace(e)]]);
    });
    c.addEventListener("pointerup", (e) => {
      if (BUTTON_UP[e.button] !== undefined) send([[BUTTON_UP[e.button], 0, mousePlace(e)]]);
    });
    c.addEventListener("contextmenu", (e) => e.preventDefault());
    c.addEventListener("wheel", (e) => {
      e.preventDefault();
      if (e.deltaY !== 0) send([[522, (((e.deltaY < 0 ? 120 : -120) & 0xffff) << 16) >>> 0, mousePlace(e)]]);
    }, { passive: false });
    c.addEventListener("focus", () => send([[7, 0, 0]]));
    c.addEventListener("blur", () => send([[8, 0, 0]]));
    return c.transferControlToOffscreen ? c.transferControlToOffscreen() : null;
  }
  function showWindow(title, width, height) {
    windowSize = [width, height];
    gameTitle.textContent = title || "Window";
    game.hidden = false;
    game.classList.remove("ended");
    canvas.style.aspectRatio = width + " / " + height;
    canvas.style.width = width + "px";
    canvas.focus({ preventScroll: true });
    pollPads();
  }
  function hideWindow() {
    game.hidden = true;
    game.classList.remove("ended");
    cancelAnimationFrame(padTimer);
    padsSent = "";
  }
  function startAudio() {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    if (!audio) {
      audio = new Context({ sampleRate: 44100 });
      audioGain = audio.createGain();
      audioGain.connect(audio.destination);
    }
    if (audio.state === "suspended") audio.resume();
    audioNext = 0;
  }
  function stopAudio() {
    if (!audio) return;
    audioGain.disconnect();
    audioGain = audio.createGain();
    audioGain.gain.value = audioVolume;
    audioGain.connect(audio.destination);
    audioNext = 0;
  }
  // One buffer of 16-bit stereo from the program, played right after the one before it
  function playSamples(samples) {
    if (!audio) return;
    const frames = samples.length / 2;
    const buffer = audio.createBuffer(2, frames, 44100);
    const left = buffer.getChannelData(0), right = buffer.getChannelData(1);
    for (let i = 0; i < frames; i++) {
      left[i] = samples[i * 2] / 32768;
      right[i] = samples[i * 2 + 1] / 32768;
    }
    const player = audio.createBufferSource();
    player.buffer = buffer;
    player.connect(audioGain);
    audioNext = Math.max(audioNext, audio.currentTime + 0.03);
    player.start(audioNext);
    audioNext += frames / 44100;
  }
  // Gamepads, read each frame while a window is open, and sent when something changes
  function pollPads() {
    cancelAnimationFrame(padTimer);
    if (game.hidden || !worker) return;
    const pads = [];
    for (const pad of navigator.getGamepads ? navigator.getGamepads() : []) {
      if (!pad || pads.length >= 4) continue;
      const b = pad.buttons;
      pads.push({ buttons: b.map((x) => x.pressed), triggers: [b[6] ? b[6].value : 0, b[7] ? b[7].value : 0], axes: Array.from(pad.axes), packet: 0 });
    }
    const text = JSON.stringify(pads);
    if (text !== padsSent) {
      padsSent = text;
      pads.forEach((pad, i) => (pad.packet = Date.now() & 0x7fffffff));
      worker.postMessage({ type: "pads", pads });
    }
    padTimer = requestAnimationFrame(pollPads);
  }
  $("game-close").addEventListener("click", () => send([[16, 0, 0]]));
  function onScreenMessage(m) {
    switch (m.type) {
      case "window": showWindow(m.title, m.width, m.height); return true;
      case "window-show": return true;
      case "window-title": gameTitle.textContent = m.title; return true;
      case "window-size":
        windowSize = [m.width, m.height];
        canvas.style.aspectRatio = m.width + " / " + m.height;
        canvas.style.width = m.width + "px";
        return true;
      case "window-closed": hideWindow(); return true;
      case "window-ended": game.classList.add("ended"); return true;
      case "sound": playSamples(m.samples); return true;
      case "sound-stop": stopAudio(); return true;
      case "sound-volume":
        audioVolume = m.volume;
        if (audioGain) audioGain.gain.value = m.volume;
        return true;
    }
    return false;
  }

  // --- Running ---

  let worker = null;
  let workerUrl = null;
  let decoder = null;
  let printedAny = false;
  let started = 0;
  let tick = 0;

  function makeWorker() {
    if (!workerUrl) {
      const code = $("engine").textContent + "\n" + $("worker-code").textContent;
      workerUrl = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
    }
    return new Worker(workerUrl);
  }
  function bytesToArray(bytes) {
    const out = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) out[i] = bytes.charCodeAt(i);
    return out;
  }
  const seconds = (ms) => (ms < 1000 ? Math.max(1, Math.round(ms)) + " ms" : (ms / 1000).toFixed(ms < 10000 ? 2 : 1) + " s");
  function setRunning(on) {
    stopButton.hidden = !on;
    clearInterval(tick);
    if (on) {
      status.textContent = "Running...";
      tick = setInterval(() => (status.textContent = "Running... " + seconds(performance.now() - started)), 500);
    }
  }
  function stop(words) {
    if (!worker) return;
    worker.terminate();
    worker = null;
    stopAudio();
    if (!game.hidden) game.classList.add("ended");
    cancelAnimationFrame(padTimer);
    setRunning(false);
    if (words) {
      if (decoder) append(decoder.decode(), "");
      append((printedAny ? "\n" : "") + words + "\n", "note");
      status.textContent = "Stopped after " + seconds(performance.now() - started);
    }
  }
  function run() {
    stop(null);
    clearOutput();
    printedAny = false;
    decoder = new TextDecoder();
    started = performance.now();
    hideWindow();
    startAudio();
    worker = makeWorker();
    const mine = worker;
    const offscreen = newCanvas();
    worker.onmessage = (message) => {
      if (worker !== mine) return;
      const m = message.data;
      if (onScreenMessage(m)) return;
      if (m.type === "out") {
        const text = decoder.decode(bytesToArray(m.bytes), { stream: true });
        if (text) printedAny = true;
        append(text, "");
      } else if (m.type === "warn") append(m.text + "\n", "warn");
      else if (m.type === "done") finish(m);
    };
    worker.onerror = (e) => {
      if (worker !== mine) return;
      append("The playground itself hit a problem: " + e.message + "\n", "err");
      stop(null);
      status.textContent = "Something went wrong";
    };
    const job = { source: source.value, stdin: stdin.value, fileName: FILE, files: [...files], canvas: offscreen };
    worker.postMessage(job, offscreen ? [offscreen] : []);
    setRunning(true);
  }
  function finish(m) {
    append(decoder.decode(), "");
    worker.terminate();
    worker = null;
    cancelAnimationFrame(padTimer);
    if (!game.hidden) game.classList.add("ended");
    setRunning(false);
    if (m.files) setFiles(m.files);
    if (m.compileErrors) {
      append(m.compileErrors, "err");
      status.textContent = "Fix the mistake above, then run it again";
      return;
    }
    if (m.error) append((printedAny ? "" : "") + m.error, "err");
    if (m.crash) append("The playground itself hit a problem, which is a bug in the playground, not in your code:\n" + m.crash + "\n", "err");
    if (m.stoppedFor) append("\nStopped, because " + m.stoppedFor + ".\n", "note");
    if (!printedAny && !m.error && !m.crash) append("The program finished without printing anything.\n", "note");
    status.textContent = m.exitCode === 0 ? "Finished in " + seconds(m.ms) : "Stopped with exit code " + m.exitCode + " after " + seconds(m.ms);
  }
  runButton.addEventListener("click", run);
  stopButton.addEventListener("click", () => stop("Stopped."));
  $("clear").addEventListener("click", clearOutput);

  // --- Files: what programs write stays for the next run, like a folder on disk ---

  const SAVE_FILES = "jamo-playground-files";
  const MOST_SAVED_FILES = 2 * 1024 * 1024;
  const filesPanel = $("files"), filesTab = $("tab-files"), inputTab = $("tab-input");
  let files = new Map();
  const sizeWords = (n) => (n < 1024 ? n + (n === 1 ? " byte" : " bytes") : n < 1048576 ? (n / 1024).toFixed(1) + " KB" : (n / 1048576).toFixed(1) + " MB");
  function setFiles(list) {
    files = new Map(list);
    renderFiles();
    try {
      const total = [...files.values()].reduce((sum, d) => sum + d.length, 0);
      if (total <= MOST_SAVED_FILES) localStorage.setItem(SAVE_FILES, JSON.stringify([...files]));
    } catch (e) {
      // Too big or not allowed: the files still last until the page closes
    }
  }
  function showTab(which) {
    const showFiles = which === "files";
    filesPanel.hidden = !showFiles;
    stdin.hidden = showFiles;
    filesTab.classList.toggle("on", showFiles);
    inputTab.classList.toggle("on", !showFiles);
    filesTab.setAttribute("aria-selected", String(showFiles));
    inputTab.setAttribute("aria-selected", String(!showFiles));
  }
  function download(path, data) {
    const bytes = Uint8Array.from(data, (c) => c.charCodeAt(0));
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([bytes]));
    link.download = path.split(/[\\/]/).pop();
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  function renderFiles() {
    filesTab.textContent = files.size ? "Files (" + files.size + ")" : "Files";
    filesPanel.textContent = "";
    if (files.size === 0) {
      const empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = "Files your program writes show up here, and stay for the next run. Add one with Upload for read_file to read.";
      filesPanel.appendChild(empty);
    }
    for (const [path, data] of files) {
      const row = document.createElement("div");
      row.className = "file";
      const name = document.createElement("button");
      name.className = "name";
      name.textContent = path;
      name.title = "Show what's in it";
      const size = document.createElement("span");
      size.className = "size";
      size.textContent = sizeWords(data.length);
      const save = document.createElement("button");
      save.textContent = "Download";
      save.addEventListener("click", () => download(path, data));
      const remove = document.createElement("button");
      remove.textContent = "Delete";
      remove.addEventListener("click", () => {
        files.delete(path);
        setFiles([...files]);
      });
      const preview = document.createElement("pre");
      preview.className = "preview";
      preview.hidden = true;
      name.addEventListener("click", () => {
        if (preview.hidden) {
          const text = new TextDecoder().decode(Uint8Array.from(data.slice(0, 20000), (c) => c.charCodeAt(0)));
          preview.textContent = text + (data.length > 20000 ? "\n..." : "") || "(empty)";
        }
        preview.hidden = !preview.hidden;
      });
      row.append(name, size, save, remove);
      filesPanel.append(row, preview);
    }
    const bar = document.createElement("div");
    bar.className = "file-tools";
    const upload = document.createElement("button");
    upload.textContent = "Upload";
    upload.addEventListener("click", () => picker.click());
    bar.appendChild(upload);
    if (files.size) {
      const clear = document.createElement("button");
      clear.textContent = "Delete all";
      clear.addEventListener("click", () => setFiles([]));
      bar.appendChild(clear);
    }
    filesPanel.appendChild(bar);
  }
  const picker = document.createElement("input");
  picker.type = "file";
  picker.multiple = true;
  picker.addEventListener("change", async () => {
    for (const file of picker.files) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let data = "";
      for (let i = 0; i < bytes.length; i += 8192) data += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
      files.set(file.name, data);
    }
    picker.value = "";
    setFiles([...files]);
    showTab("files");
  });
  filesTab.addEventListener("click", () => showTab("files"));
  inputTab.addEventListener("click", () => showTab("input"));
  try {
    const saved = JSON.parse(localStorage.getItem(SAVE_FILES) || "[]");
    if (Array.isArray(saved)) files = new Map(saved);
  } catch (e) {
    // No saved files
  }
  renderFiles();

  // --- Saving, sharing and examples ---

  let saveTimer = 0;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(SAVE_CODE, source.value);
        localStorage.setItem(SAVE_INPUT, stdin.value);
      } catch (e) {
        // Saving is a nicety; private windows may not allow it
      }
    }, 300);
  }
  stdin.addEventListener("input", save);

  const toBase64 = (text) => btoa(String.fromCharCode(...new TextEncoder().encode(text))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  function fromBase64(text) {
    const raw = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    return new TextDecoder().decode(Uint8Array.from(raw, (c) => c.charCodeAt(0)));
  }
  $("share").addEventListener("click", async () => {
    let hash = "code=" + toBase64(source.value);
    if (stdin.value) hash += "&input=" + toBase64(stdin.value);
    history.replaceState(null, "", "#" + hash);
    try {
      await navigator.clipboard.writeText(location.href);
      status.textContent = "Link copied. Anyone who opens it sees this code.";
    } catch (e) {
      status.textContent = "Copy the link from the address bar to share this code.";
    }
  });

  function loadText(code, input) {
    // Set straight in: the browser's insertText takes seconds for a long example (13 s for Star Guard),
    // freezing the page, so loading a whole example isn't something Ctrl+Z can undo
    source.focus();
    source.value = code;
    source.setSelectionRange(0, 0);
    source.scrollTop = 0;
    stdin.value = input || "";
    changed();
  }
  for (let i = 0; i < EXAMPLES.length; i++) {
    const option = document.createElement("option");
    option.value = String(i);
    option.textContent = EXAMPLES[i].name;
    examples.appendChild(option);
  }
  examples.addEventListener("change", () => {
    const example = EXAMPLES[parseInt(examples.value, 10)];
    examples.value = "";
    if (!example) return;
    loadText(example.code, example.input);
    run();
  });

  // --- Starting ---

  function startingCode() {
    const hash = new URLSearchParams(location.hash.slice(1));
    if (hash.has("code")) {
      try {
        return { code: fromBase64(hash.get("code")), input: hash.has("input") ? fromBase64(hash.get("input")) : "" };
      } catch (e) {
        status.textContent = "That share link looks broken, so here's an example instead.";
      }
    }
    // #example=Snake opens an example by its name in the menu, without "Window: ", in any capitals
    if (hash.has("example")) {
      const wanted = hash.get("example").toLowerCase().replace(/^window:\s*/, "");
      const found = EXAMPLES.find((e) => e.name.toLowerCase().replace(/^window:\s*/, "") === wanted);
      if (found) return { code: found.code, input: found.input };
    }
    try {
      const saved = localStorage.getItem(SAVE_CODE);
      if (saved !== null && saved.trim() !== "") return { code: saved, input: localStorage.getItem(SAVE_INPUT) || "" };
    } catch (e) {
      // No saved code
    }
    return { code: EXAMPLES[0].code, input: EXAMPLES[0].input };
  }
  const first = startingCode();
  source.value = first.code;
  stdin.value = first.input;
  render();
  liveCheck();
  window.JamoPlayground = { run, stop, goToLine, loadText, get output() { return output.textContent; }, get status() { return status.textContent; }, get check() { return check.textContent; } };
})();
