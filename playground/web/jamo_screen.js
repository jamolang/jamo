// Jamo in the browser, part 5: windows, drawing, sound and gamepads, for window.jamo, gfx.jamo, g3d.jamo,
// sound.jamo and gamepad.jamo. The program runs in a worker that holds the page's canvas (an OffscreenCanvas),
// so OpenGL calls become WebGL 2 calls on it. Keys and the mouse come from the page as window messages, which
// PeekMessageW hands out and DispatchMessageW passes to the program's own window function, as on Windows.
// Text is drawn by GDI on Windows: here a 2D canvas draws it, and GdiFlush copies its pixels into the
// program's memory. Sound buffers go to the page, which plays them with Web Audio.
(function () {
  "use strict";
  const J = (globalThis.JamoLang = globalThis.JamoLang || {});
  if (!J.addWindows) return;

  const WINDOW_HANDLE = 0x20000;
  const DC_HANDLE = 0x7000;
  const SOUND_HANDLE = 0x9000;
  const SOUND_RATE = 44100;
  const GL_BGRA = 32993;
  const XINPUT_NOT_CONNECTED = 1167;

  // --- The screen: one window, its canvas, and what the page sends ---

  class Screen {
    constructor(m, options) {
      this.m = m;
      this.canvas = options.canvas || null;
      this.post = options.post || (() => {});
      this.events = options.events || [];
      this.pads = options.pads || [];
      this.window = null;
      this.classProc = 0;
      this.gl = null;
      this.objects = new Map();
      this.nextObject = 1;
      this.uniforms = [];
      this.gdi = new Map();
      this.nextGdi = 0x3000;
      this.sound = null;
    }
    // When the program ends: the page hides the window and stops the sound
    end() {
      if (this.window && !this.window.closed) this.post({ type: "window-ended" });
      if (this.sound) this.post({ type: "sound-stop" });
      this.window = null;
    }
    needCanvas() {
      if (!this.canvas) this.m.fail("windows only open on the playground page, where the program can show them");
    }
    // Gives back the bytes of the program's memory from an address, copied, since WebGL won't read from memory that can grow
    bytes(address, size) {
      const place = this.m.mem.at(address, 0, size);
      return this.m.mem.bytes.slice(place, place + size);
    }
    floats(address, count) {
      return new Float32Array(this.bytes(address, count * 4).buffer);
    }
    cText(address) {
      const mem = this.m.mem;
      let place = mem.at(address, 0, 1);
      let text = "";
      while (place < mem.top && mem.bytes[place] !== 0) text += String.fromCharCode(mem.bytes[place++]);
      return text;
    }
    // GL names are numbers; WebGL's are objects, kept here by number
    make(count, place, maker) {
      for (let i = 0; i < count; i++) {
        const id = this.nextObject++;
        this.objects.set(id, maker());
        this.m.mem.poke("i32", place, i * 4, id);
      }
    }
    drop(count, place, remover) {
      for (let i = 0; i < count; i++) {
        const id = this.m.mem.peek("i32", place, i * 4);
        const thing = this.objects.get(id);
        if (thing) remover(thing);
        this.objects.delete(id);
      }
    }
    get(id) {
      return id === 0 ? null : this.objects.get(id) || null;
    }
    newGdi(thing) {
      const handle = (this.nextGdi += 4);
      this.gdi.set(handle, thing);
      return handle;
    }
    // Sound buffers finish as the page plays them, by the clock
    tickSound() {
      const s = this.sound;
      if (!s) return;
      const now = performance.now();
      while (s.queue.length && s.queue[0].end <= now) {
        const done = s.queue.shift();
        const mem = this.m.mem;
        mem.poke("i32", done.header, 24, mem.peek("i32", done.header, 24) | 1);
        s.played += done.frames;
      }
    }
  }

  const add = J.addWindows;
  const need = (m) => {
    if (!m.screen) m.fail("windows, drawing and sound only work on the playground page");
    return m.screen;
  };
  const glOf = (m) => {
    const s = need(m);
    if (!s.gl) m.fail("OpenGL was used before start_gfx made its context");
    return s.gl;
  };

  // --- Windows and messages ---

  add("kernel32.dll", {
    GetModuleHandleW: () => 0x400000,
    VirtualAlloc: (m, place, size) => m.mem.alloc(Number(size)),
    VirtualFree: () => true,
  });
  add("winmm.dll", {
    timeBeginPeriod: () => 0,
    timeEndPeriod: () => 0,
  });
  add("user32.dll", {
    RegisterClassExW(m, details) {
      need(m).classProc = Number(m.mem.peek("i64", details, 8));
      return 0xc000;
    },
    AdjustWindowRect: () => true,
    LoadCursorW: () => 0x10003,
    CreateWindowExW(m, extraStyle, className, title, style, x, y, width, height) {
      const s = need(m);
      s.needCanvas();
      if (s.window && !s.window.closed) m.fail("the playground shows one window at a time");
      width = Math.max(1, Math.min(4096, width));
      height = Math.max(1, Math.min(4096, height));
      s.canvas.width = width;
      s.canvas.height = height;
      s.window = { handle: WINDOW_HANDLE, proc: s.classProc, long: 0, width, height, closed: false };
      s.post({ type: "window", title: J.fromBytes(m.mem.readWide(title)), width, height });
      return WINDOW_HANDLE;
    },
    ShowWindow(m) {
      need(m).post({ type: "window-show" });
      return false;
    },
    PeekMessageW(m, message) {
      const s = need(m);
      s.tickSound();
      if (s.events.length > 0) {
        const [kind, first, second] = s.events.shift();
        m.mem.poke("i64", message, 0, s.window ? s.window.handle : 0);
        m.mem.poke("i32", message, 8, kind);
        m.mem.poke("i64", message, 16, first);
        m.mem.poke("i64", message, 24, second);
        return true;
      }
      const breath = m.breatheSometimes();
      return breath ? breath.then(() => false) : false;
    },
    TranslateMessage: () => false,
    DispatchMessageW(m, message) {
      const s = need(m);
      const proc = s.window ? s.window.proc : 0;
      const fn = m.callbacks[(proc - J.CALLBACK_START) / 16];
      if (!fn) return 0;
      return fn(m.mem.peek("i64", message, 0), m.mem.peek("i32", message, 8) >>> 0, m.mem.peek("i64", message, 16), m.mem.peek("i64", message, 24));
    },
    DefWindowProcW: () => 0,
    SetWindowLongPtrW(m, handle, index, value) {
      const s = need(m);
      if (!s.window) return 0;
      const old = s.window.long;
      s.window.long = value;
      return old;
    },
    GetWindowLongPtrW: (m) => (m.screen && m.screen.window ? m.screen.window.long : 0),
    DestroyWindow(m) {
      const s = need(m);
      if (s.window && !s.window.closed) {
        s.window.closed = true;
        s.post({ type: "window-closed" });
      }
      return true;
    },
    SetWindowTextW(m, handle, title) {
      need(m).post({ type: "window-title", title: J.fromBytes(m.mem.readWide(title)) });
      return true;
    },
    SetWindowPos(m, handle, after, x, y, width, height, flags) {
      const s = need(m);
      if (!s.window || flags & 1) return true;
      width = Math.max(1, Math.min(4096, width));
      height = Math.max(1, Math.min(4096, height));
      s.canvas.width = width;
      s.canvas.height = height;
      s.window.width = width;
      s.window.height = height;
      s.events.push([5, 0, (width & 0xffff) | ((height & 0xffff) << 16)]);
      s.post({ type: "window-size", width, height });
      return true;
    },
    GetDC: () => DC_HANDLE,
    ReleaseDC: () => 1,
  });

  // --- GDI: text drawn into a picture in memory ---

  // The CSS font for a GDI one. A negative height is the letters' size; a positive one is the whole line's
  function cssFont(font) {
    const size = font.height < 0 ? -font.height : Math.max(1, Math.round(font.height * 0.8));
    const face = font.face.replace(/"/g, "");
    return (font.italic ? "italic " : "") + (font.weight || 400) + " " + size + 'px "' + face + '", "Segoe UI", system-ui, sans-serif';
  }
  const colorText = (c) => "rgb(" + (c & 255) + "," + ((c >> 8) & 255) + "," + ((c >> 16) & 255) + ")";

  add("gdi32.dll", {
    ChoosePixelFormat: () => 1,
    SetPixelFormat: () => true,
    SwapBuffers: () => true,
    CreateCompatibleDC: (m) => need(m).newGdi({ kind: "dc", bitmap: 0, font: 0, text: 0, back: 0xffffff }),
    CreateDIBSection(m, dc, info, usage, bits) {
      const s = need(m);
      const width = m.mem.peek("i32", info, 4);
      const height = Math.abs(m.mem.peek("i32", info, 8));
      const address = m.mem.alloc(width * height * 4);
      m.mem.poke("i64", bits, 0, address);
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, width, height);
      return s.newGdi({ kind: "bitmap", width, height, address, canvas, ctx, changed: false });
    },
    SelectObject(m, dc, thing) {
      const s = need(m);
      const d = s.gdi.get(Number(dc));
      const t = s.gdi.get(Number(thing));
      if (!d || !t) return 0;
      const slot = t.kind === "font" ? "font" : "bitmap";
      const old = d[slot];
      d[slot] = Number(thing);
      return old;
    },
    CreateFontW(m, height, width, escapement, orientation, weight, italic, underline, strikeOut, charSet, precision, clip, quality, pitch, face) {
      return need(m).newGdi({ kind: "font", height, weight, italic: italic !== 0, face: J.fromBytes(m.mem.readWide(face)) || "Segoe UI" });
    },
    SetTextColor(m, dc, color) {
      const d = need(m).gdi.get(Number(dc));
      const old = d ? d.text : 0;
      if (d) d.text = color;
      return old;
    },
    SetBkColor(m, dc, color) {
      const d = need(m).gdi.get(Number(dc));
      const old = d ? d.back : 0;
      if (d) d.back = color;
      return old;
    },
    TextOutW(m, dc, x, y, text, count) {
      const s = need(m);
      const d = s.gdi.get(Number(dc));
      const picture = d && s.gdi.get(d.bitmap);
      if (!picture) return false;
      const font = s.gdi.get(d.font) || { height: -16, weight: 400, italic: false, face: "Segoe UI" };
      const words = J.fromBytes(m.mem.readWide(text)).slice(0, count);
      const ctx = picture.ctx;
      ctx.font = cssFont(font);
      const measured = ctx.measureText(words);
      const ascent = Math.round(measured.fontBoundingBoxAscent || ctx.measureText("Hg").actualBoundingBoxAscent || 12);
      const descent = Math.round(measured.fontBoundingBoxDescent || 4);
      ctx.fillStyle = colorText(d.back);
      ctx.fillRect(x, y, Math.ceil(measured.width), ascent + descent);
      ctx.fillStyle = colorText(d.text);
      ctx.textBaseline = "alphabetic";
      ctx.fillText(words, x, y + ascent);
      picture.changed = true;
      return true;
    },
    GetCharWidth32W(m, dc, first, last, widths) {
      const s = need(m);
      const d = s.gdi.get(Number(dc));
      const picture = d && s.gdi.get(d.bitmap);
      const ctx = picture ? picture.ctx : new OffscreenCanvas(1, 1).getContext("2d");
      ctx.font = cssFont(s.gdi.get(d && d.font) || { height: -16, weight: 400, face: "Segoe UI" });
      for (let c = first; c <= last; c++) m.mem.poke("i32", widths, (c - first) * 4, Math.round(ctx.measureText(String.fromCharCode(c)).width));
      return true;
    },
    // Copies what was drawn into the program's memory, as blue, green, red and an empty byte
    GdiFlush(m) {
      const s = need(m);
      for (const picture of s.gdi.values()) {
        if (picture.kind !== "bitmap" || !picture.changed) continue;
        const rgba = picture.ctx.getImageData(0, 0, picture.width, picture.height).data;
        const place = m.mem.at(picture.address, 0, rgba.length);
        const out = m.mem.bytes;
        for (let i = 0; i < rgba.length; i += 4) {
          out[place + i] = rgba[i + 2];
          out[place + i + 1] = rgba[i + 1];
          out[place + i + 2] = rgba[i];
          out[place + i + 3] = 0;
        }
        picture.changed = false;
      }
      return true;
    },
    DeleteObject: (m, thing) => (m.screen ? m.screen.gdi.delete(Number(thing)) : false),
    DeleteDC: (m, dc) => (m.screen ? m.screen.gdi.delete(Number(dc)) : false),
  });

  // --- OpenGL, as WebGL 2 ---

  // OpenGL 3.3's shading language and WebGL 2's are nearly the same: only the first line and the precision differ
  const webShader = (source) => source.replace(/^\s*#version\s+3[0-9]0(\s+core)?[^\n]*\n/, "#version 300 es\nprecision highp float;\nprecision highp int;\n");

  add("opengl32.dll", {
    wglCreateContext: () => 1,
    wglMakeCurrent: () => true,
    wglDeleteContext: () => true,
  });
  add("opengl", {
    wglCreateContextAttribsARB(m) {
      const s = need(m);
      s.needCanvas();
      if (!s.gl) {
        s.gl = s.canvas.getContext("webgl2", { antialias: false, alpha: false, depth: true, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false });
        if (!s.gl) m.fail("this browser can't draw with WebGL 2, which the playground uses in place of OpenGL");
      }
      return 2;
    },
    glViewport: (m, x, y, w, h) => glOf(m).viewport(x, y, w, h),
    glClearColor: (m, r, g, b, a) => glOf(m).clearColor(r, g, b, a),
    glClear: (m, mask) => glOf(m).clear(mask),
    glEnable: (m, what) => glOf(m).enable(what),
    glDisable: (m, what) => glOf(m).disable(what),
    glBlendFunc: (m, from, to) => glOf(m).blendFunc(from, to),
    glGenVertexArrays: (m, count, place) => need(m).make(count, place, () => glOf(m).createVertexArray()),
    glBindVertexArray: (m, id) => glOf(m).bindVertexArray(need(m).get(id)),
    glDeleteVertexArrays: (m, count, place) => need(m).drop(count, place, (t) => glOf(m).deleteVertexArray(t)),
    glGenBuffers: (m, count, place) => need(m).make(count, place, () => glOf(m).createBuffer()),
    glBindBuffer: (m, target, id) => glOf(m).bindBuffer(target, need(m).get(id)),
    glBufferData(m, target, size, data, usage) {
      const gl = glOf(m);
      if (Number(data) === 0) gl.bufferData(target, Number(size), usage);
      else gl.bufferData(target, need(m).bytes(data, Number(size)), usage);
    },
    glBufferSubData: (m, target, offset, size, data) => glOf(m).bufferSubData(target, Number(offset), need(m).bytes(data, Number(size))),
    glDeleteBuffers: (m, count, place) => need(m).drop(count, place, (t) => glOf(m).deleteBuffer(t)),
    glVertexAttribPointer: (m, index, size, kind, normalized, stride, offset) => glOf(m).vertexAttribPointer(index, size, kind, normalized, stride, Number(offset)),
    glEnableVertexAttribArray: (m, index) => glOf(m).enableVertexAttribArray(index),
    glCreateShader(m, kind) {
      const s = need(m);
      const id = s.nextObject++;
      s.objects.set(id, s.gl.createShader(kind));
      return id;
    },
    glShaderSource(m, shader, count, texts, lengths) {
      const s = need(m);
      let source = "";
      for (let i = 0; i < count; i++) {
        const place = m.mem.peek("i64", texts, i * 8);
        if (Number(lengths) !== 0 && m.mem.peek("i32", lengths, i * 4) >= 0) source += J.fromBytes(m.mem.text(place, m.mem.peek("i32", lengths, i * 4)));
        else source += s.cText(place);
      }
      s.gl.shaderSource(s.get(shader), webShader(source));
    },
    glCompileShader(m, shader) {
      const s = need(m);
      s.gl.compileShader(s.get(shader));
    },
    glGetShaderiv(m, shader, what, place) {
      const s = need(m);
      const gl = s.gl;
      const sh = s.get(shader);
      let value = 0;
      if (what === 35713) value = gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? 1 : 0;
      else if (what === 35716) value = (gl.getShaderInfoLog(sh) || "").length + 1;
      else if (what === 35663) value = gl.getShaderParameter(sh, gl.SHADER_TYPE);
      m.mem.poke("i32", place, 0, value);
    },
    glGetShaderInfoLog(m, shader, size, length, log) {
      const s = need(m);
      const words = J.toBytes(s.gl.getShaderInfoLog(s.get(shader)) || "").slice(0, Math.max(0, size - 1));
      if (Number(log) !== 0 && size > 0) {
        m.mem.put(log, words);
        m.mem.poke("u8", log, words.length, 0);
      }
      if (Number(length) !== 0) m.mem.poke("i32", length, 0, words.length);
    },
    glDeleteShader(m, shader) {
      const s = need(m);
      s.gl.deleteShader(s.get(shader));
      s.objects.delete(shader);
    },
    glCreateProgram(m) {
      const s = need(m);
      const id = s.nextObject++;
      s.objects.set(id, s.gl.createProgram());
      return id;
    },
    glAttachShader: (m, program, shader) => glOf(m).attachShader(need(m).get(program), need(m).get(shader)),
    glLinkProgram: (m, program) => glOf(m).linkProgram(need(m).get(program)),
    glGetProgramiv(m, program, what, place) {
      const s = need(m);
      const gl = s.gl;
      let value = 0;
      if (what === 35714) {
        value = gl.getProgramParameter(s.get(program), gl.LINK_STATUS) ? 1 : 0;
        if (!value) console.warn(gl.getProgramInfoLog(s.get(program)));
      }
      m.mem.poke("i32", place, 0, value);
    },
    glUseProgram: (m, program) => glOf(m).useProgram(need(m).get(program)),
    glDeleteProgram(m, program) {
      const s = need(m);
      s.gl.deleteProgram(s.get(program));
      s.objects.delete(program);
    },
    glGetUniformLocation(m, program, name) {
      const s = need(m);
      const place = s.gl.getUniformLocation(s.get(program), s.cText(name));
      if (!place) return -1;
      s.uniforms.push(place);
      return s.uniforms.length - 1;
    },
    glUniform1i: (m, at, a) => at >= 0 && glOf(m).uniform1i(need(m).uniforms[at], a),
    glUniform1f: (m, at, a) => at >= 0 && glOf(m).uniform1f(need(m).uniforms[at], a),
    glUniform2f: (m, at, a, b) => at >= 0 && glOf(m).uniform2f(need(m).uniforms[at], a, b),
    glUniform3f: (m, at, a, b, c) => at >= 0 && glOf(m).uniform3f(need(m).uniforms[at], a, b, c),
    glUniform4f: (m, at, a, b, c, d) => at >= 0 && glOf(m).uniform4f(need(m).uniforms[at], a, b, c, d),
    glUniformMatrix4fv: (m, at, count, transpose, values) => at >= 0 && glOf(m).uniformMatrix4fv(need(m).uniforms[at], transpose, need(m).floats(values, count * 16)),
    glGenTextures: (m, count, place) => need(m).make(count, place, () => glOf(m).createTexture()),
    glBindTexture: (m, target, id) => glOf(m).bindTexture(target, need(m).get(id)),
    glTexImage2D(m, target, level, inside, width, height, border, format, kind, data) {
      const pixels = Number(data) === 0 ? null : need(m).bytes(data, width * height * 4);
      glOf(m).texImage2D(target, level, inside, width, height, border, format, kind, pixels);
    },
    glTexParameteri: (m, target, what, value) => glOf(m).texParameteri(target, what, value),
    glGenerateMipmap: (m, target) => glOf(m).generateMipmap(target),
    glDeleteTextures: (m, count, place) => need(m).drop(count, place, (t) => glOf(m).deleteTexture(t)),
    glPixelStorei: (m, what, value) => glOf(m).pixelStorei(what, value),
    glDrawArrays: (m, mode, first, count) => glOf(m).drawArrays(mode, first, count),
    glReadPixels(m, x, y, width, height, format, kind, place) {
      const gl = glOf(m);
      const pixels = new Uint8Array(width * height * 4);
      gl.readPixels(x, y, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      if (format === GL_BGRA) {
        for (let i = 0; i < pixels.length; i += 4) {
          const red = pixels[i];
          pixels[i] = pixels[i + 2];
          pixels[i + 2] = red;
        }
      }
      const at = m.mem.at(place, 0, pixels.length);
      m.mem.bytes.set(pixels, at);
    },
    glGenFramebuffers: (m, count, place) => need(m).make(count, place, () => glOf(m).createFramebuffer()),
    glBindFramebuffer: (m, target, id) => glOf(m).bindFramebuffer(target, need(m).get(id)),
    glDeleteFramebuffers: (m, count, place) => need(m).drop(count, place, (t) => glOf(m).deleteFramebuffer(t)),
    glGenRenderbuffers: (m, count, place) => need(m).make(count, place, () => glOf(m).createRenderbuffer()),
    glBindRenderbuffer: (m, target, id) => glOf(m).bindRenderbuffer(target, need(m).get(id)),
    glRenderbufferStorage: (m, target, format, width, height) => glOf(m).renderbufferStorage(target, format, width, height),
    glFramebufferRenderbuffer: (m, target, attachment, kind, id) => glOf(m).framebufferRenderbuffer(target, attachment, kind, need(m).get(id)),
    glDeleteRenderbuffers: (m, count, place) => need(m).drop(count, place, (t) => glOf(m).deleteRenderbuffer(t)),
    glCheckFramebufferStatus: (m, target) => glOf(m).checkFramebufferStatus(target),
    glBlitFramebuffer: (m, a, b, c, d, e, f, g, h, mask, filter) => glOf(m).blitFramebuffer(a, b, c, d, e, f, g, h, mask, filter),
  });

  // --- Sound: 16-bit stereo buffers that the page plays ---

  add("winmm.dll", {
    waveOutGetNumDevs: (m) => (m.screen ? 1 : 0),
    waveOutOpen(m, handle) {
      const s = need(m);
      s.sound = { queue: [], playEnd: 0, played: 0, started: performance.now() };
      m.mem.poke("i64", handle, 0, SOUND_HANDLE);
      return 0;
    },
    waveOutPrepareHeader(m, handle, header) {
      m.mem.poke("i32", header, 24, m.mem.peek("i32", header, 24) | 2);
      return 0;
    },
    waveOutUnprepareHeader(m, handle, header) {
      m.mem.poke("i32", header, 24, m.mem.peek("i32", header, 24) & ~2);
      return 0;
    },
    waveOutWrite(m, handle, header) {
      const s = need(m);
      if (!s.sound) return 5;
      const size = m.mem.peek("i32", header, 8);
      const data = s.bytes(m.mem.peek("i64", header, 0), size);
      const frames = size / 4;
      m.mem.poke("i32", header, 24, m.mem.peek("i32", header, 24) & ~1);
      const now = performance.now();
      s.sound.playEnd = Math.max(s.sound.playEnd, now + 30) + (frames * 1000) / SOUND_RATE;
      s.sound.queue.push({ header, end: s.sound.playEnd, frames });
      s.post({ type: "sound", samples: new Int16Array(data.buffer) }, [data.buffer]);
      return 0;
    },
    waveOutReset(m) {
      const s = need(m);
      if (s.sound) {
        for (const q of s.sound.queue) m.mem.poke("i32", q.header, 24, m.mem.peek("i32", q.header, 24) | 1);
        s.sound.queue = [];
        s.sound.playEnd = 0;
      }
      s.post({ type: "sound-stop" });
      return 0;
    },
    waveOutClose(m) {
      const s = need(m);
      s.sound = null;
      return 0;
    },
    waveOutSetVolume(m, handle, volume) {
      need(m).post({ type: "sound-volume", volume: (volume & 0xffff) / 65535 });
      return 0;
    },
    waveOutGetPosition(m, handle, time) {
      const s = need(m);
      s.tickSound();
      m.mem.poke("i32", time, 4, s.sound ? s.sound.played : 0);
      return 0;
    },
  });

  // --- Gamepads: what the page reads from the browser's Gamepad API, shaped like XInput ---

  // Standard gamepad buttons, in the browser's order, as XInput's button bits
  const PAD_BITS = [0x1000, 0x2000, 0x4000, 0x8000, 0x0100, 0x0200, 0, 0, 0x0020, 0x0010, 0x0040, 0x0080, 0x0001, 0x0002, 0x0004, 0x0008];
  const stick = (v) => Math.max(-32768, Math.min(32767, Math.round((v || 0) * 32767)));
  add("xinput1_4.dll", {
    XInputGetState(m, player, state) {
      const pad = m.screen && m.screen.pads[player];
      if (!pad) return XINPUT_NOT_CONNECTED;
      let buttons = 0;
      pad.buttons.forEach((down, i) => {
        if (down && PAD_BITS[i]) buttons |= PAD_BITS[i];
      });
      m.mem.poke("i32", state, 0, pad.packet);
      m.mem.poke("u16", state, 4, buttons);
      m.mem.poke("u8", state, 6, Math.round((pad.triggers[0] || 0) * 255));
      m.mem.poke("u8", state, 7, Math.round((pad.triggers[1] || 0) * 255));
      const axes = [stick(pad.axes[0]), stick(-pad.axes[1]), stick(pad.axes[2]), stick(-pad.axes[3])];
      axes.forEach((v, i) => m.mem.poke("u16", state, 8 + i * 2, v & 0xffff));
      return 0;
    },
    XInputSetState: (m, player) => (m.screen && m.screen.pads[player] ? 0 : XINPUT_NOT_CONNECTED),
  });

  J.Screen = Screen;
})();
