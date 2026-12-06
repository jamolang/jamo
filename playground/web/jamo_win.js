// Jamo in the browser, part 4: the bits of Windows the console libraries need. Memory that memory( ), wide( ),
// peek and poke use, a pretend disk for read_file, write_file and files.jamo, and stand-ins for the Windows
// functions that math, text, time, term, files, log and test call, so those libraries run here unchanged.
(function () {
  "use strict";
  const J = (globalThis.JamoLang = globalThis.JamoLang || {});

  const MEMORY_START = 0x10000000;
  const MEMORY_MOST = 512 * 1024 * 1024;
  const FIRST_SIZE = 1024 * 1024;
  const CALLBACK_START = 0x7ff00000;
  const HANDLE_START = 0x1000;
  const CURRENT_FOLDER = "C:\\playground";
  const INVALID_HANDLE = -1;
  const FILE_ATTRIBUTE_DIRECTORY = 16;
  const FILE_ATTRIBUTE_NORMAL = 128;
  const TICKS_PER_SECOND = 10000000;
  const FILETIME_1970 = 116444736000000000n;

  // A run error that a try can't catch, like running out of memory in jamo.exe
  class JamoStop extends Error {
    constructor(words) {
      super(words);
      this.words = words;
    }
  }
  // ExitProcess ends the program on the spot with its code
  class JamoExit extends Error {
    constructor(code) {
      super("exit " + code);
      this.code = code;
    }
  }

  // --- Memory ---

  // One block that grows as memory( ) hands out more. Nothing is given back, which is fine for programs that
  // run for seconds, so there's a cap instead of Windows running out
  class Memory {
    constructor(fail) {
      this.fail = fail;
      let buffer;
      try {
        buffer = new ArrayBuffer(FIRST_SIZE, { maxByteLength: MEMORY_MOST });
      } catch (e) {
        buffer = new ArrayBuffer(FIRST_SIZE);
      }
      this.use(buffer);
      this.top = 16;
    }
    use(buffer) {
      this.buffer = buffer;
      this.bytes = new Uint8Array(buffer);
      this.view = new DataView(buffer);
    }
    grow(size) {
      if (size <= this.buffer.byteLength) return;
      if (size > MEMORY_MOST) throw new JamoStop("the program ran out of memory");
      let next = this.buffer.byteLength;
      while (next < size) next *= 2;
      next = Math.min(next, MEMORY_MOST);
      if (this.buffer.resizable) {
        this.buffer.resize(next);
        this.use(this.buffer);
      } else {
        const bigger = new ArrayBuffer(next);
        new Uint8Array(bigger).set(this.bytes);
        this.use(bigger);
      }
    }
    alloc(size) {
      size = Number(size);
      if (!(size >= 0)) size = 0;
      const at = this.top;
      this.grow(at + size + 16);
      this.top = at + Math.ceil((size + 1) / 16) * 16;
      return MEMORY_START + at;
    }
    // The place in the block for an address plus an offset, after checking all of it is memory the program got
    at(address, offset, size) {
      const place = Number(address) + Number(offset) - MEMORY_START;
      if (!(place >= 0 && place + size <= this.top)) this.fail("this address isn't memory the program got from memory( ) or wide( ), so reading or writing it would crash on Windows");
      return place;
    }
    peek(kind, address, offset) {
      const v = this.view;
      switch (kind) {
        case "i64": {
          const b = v.getBigInt64(this.at(address, offset, 8), true);
          return b >= -9007199254740991n && b <= 9007199254740991n ? Number(b) : b;
        }
        case "i32": return v.getInt32(this.at(address, offset, 4), true);
        case "u16": return v.getUint16(this.at(address, offset, 2), true);
        case "u8": return v.getUint8(this.at(address, offset, 1));
        case "f64": return v.getFloat64(this.at(address, offset, 8), true);
        case "f32": return v.getFloat32(this.at(address, offset, 4), true);
      }
      return 0;
    }
    poke(kind, address, offset, value) {
      const v = this.view;
      const low32 = (x) => (typeof x === "bigint" ? Number(BigInt.asIntN(32, x)) : x | 0);
      switch (kind) {
        case "i64": v.setBigInt64(this.at(address, offset, 8), BigInt(value), true); break;
        case "i32": v.setInt32(this.at(address, offset, 4), low32(value), true); break;
        case "u16": v.setUint16(this.at(address, offset, 2), low32(value) & 0xffff, true); break;
        case "u8": v.setUint8(this.at(address, offset, 1), low32(value) & 0xff); break;
        case "f64": v.setFloat64(this.at(address, offset, 8), value, true); break;
        case "f32": v.setFloat32(this.at(address, offset, 4), value, true); break;
      }
    }
    // Jamo text (UTF-8 bytes) as UTF-16 with a zero at the end, the way Windows' W functions take it
    wide(text) {
      const units = J.fromBytes(text);
      const address = this.alloc(units.length * 2 + 2);
      const place = address - MEMORY_START;
      for (let i = 0; i < units.length; i++) this.view.setUint16(place + i * 2, units.charCodeAt(i), true);
      return address;
    }
    // UTF-16 text that ends in a zero, back into Jamo's UTF-8 text
    readWide(address) {
      let place = this.at(address, 0, 2);
      let units = "";
      while (place + 2 <= this.top) {
        const unit = this.view.getUint16(place, true);
        if (unit === 0) break;
        units += String.fromCharCode(unit);
        place += 2;
      }
      return J.toBytes(units);
    }
    writeWide(address, text, room) {
      const units = J.fromBytes(text);
      const count = Math.min(units.length, room - 1);
      const place = this.at(address, 0, (count + 1) * 2);
      for (let i = 0; i < count; i++) this.view.setUint16(place + i * 2, units.charCodeAt(i), true);
      this.view.setUint16(place + count * 2, 0, true);
      return count;
    }
    text(address, size) {
      size = Number(size);
      if (size <= 0) return "";
      const place = this.at(address, 0, size);
      let out = "";
      for (let i = 0; i < size; i += 8192) out += String.fromCharCode.apply(null, this.bytes.subarray(place + i, place + Math.min(size, i + 8192)));
      return out;
    }
    put(address, text) {
      const place = this.at(address, 0, text.length);
      for (let i = 0; i < text.length; i++) this.bytes[place + i] = text.charCodeAt(i);
    }
  }

  // --- The pretend disk ---

  const lower = (text) => text.replace(/[A-Z]+/g, (s) => s.toLowerCase());

  // Paths work like Windows ones: / or \, any capitals, relative to C:\playground
  class Disk {
    constructor() {
      this.files = new Map();
      this.folders = new Map();
      for (const folder of ["C:", CURRENT_FOLDER]) this.folders.set(lower(folder), folder);
    }
    full(path) {
      let p = path.replace(/\//g, "\\");
      if (/^[A-Za-z]:\\/.test(p)) p = p[0].toUpperCase() + p.slice(1);
      else if (/^[A-Za-z]:/.test(p)) p = p[0].toUpperCase() + ":\\" + p.slice(2);
      else if (p.startsWith("\\")) p = "C:" + p;
      else p = CURRENT_FOLDER + "\\" + p;
      const parts = [];
      for (const part of p.split("\\").slice(1)) {
        if (part === "" || part === ".") continue;
        if (part === "..") parts.pop();
        else parts.push(part);
      }
      return [p.slice(0, 2)].concat(parts).join("\\");
    }
    key(path) {
      return lower(this.full(path));
    }
    parentKey(path) {
      const full = this.key(path);
      const at = full.lastIndexOf("\\");
      return at < 0 ? "" : full.slice(0, at);
    }
    isFile(path) {
      return this.files.has(this.key(path));
    }
    isFolder(path) {
      return this.folders.has(this.key(path));
    }
    read(path) {
      const file = this.files.get(this.key(path));
      return file ? file.data : null;
    }
    // False when its folder isn't there, or it's a folder itself
    write(path, data) {
      const key = this.key(path);
      if (this.folders.has(key) || !this.folders.has(this.parentKey(path))) return false;
      const old = this.files.get(key);
      this.files.set(key, { name: old ? old.name : this.full(path), data, changed: Date.now() });
      return true;
    }
    makeFolder(path) {
      const key = this.key(path);
      if (this.folders.has(key) || this.files.has(key) || !this.folders.has(this.parentKey(path))) return false;
      this.folders.set(key, this.full(path));
      return true;
    }
    inside(key) {
      const out = [];
      for (const [k, v] of this.files) if (k.slice(0, k.lastIndexOf("\\")) === key) out.push({ name: v.name.slice(v.name.lastIndexOf("\\") + 1), folder: false, size: v.data.length, changed: v.changed });
      for (const [k, v] of this.folders) if (k !== key && k.slice(0, k.lastIndexOf("\\")) === key) out.push({ name: v.slice(v.lastIndexOf("\\") + 1), folder: true, size: 0, changed: Date.now() });
      return out;
    }
    removeFolder(path) {
      const key = this.key(path);
      if (!this.folders.has(key) || key === lower(CURRENT_FOLDER) || key === "c:" || this.inside(key).length > 0) return false;
      this.folders.delete(key);
      return true;
    }
    remove(path) {
      return this.files.delete(this.key(path));
    }
    // Files the program made, by their path from C:\playground, for the page to list
    list() {
      const start = lower(CURRENT_FOLDER) + "\\";
      const out = [];
      for (const [k, v] of this.files) out.push({ path: k.startsWith(start) ? v.name.slice(start.length) : v.name, data: v.data });
      return out.sort((a, b) => (a.path < b.path ? -1 : 1));
    }
  }

  // --- Numbers the way C writes them ---

  // msvcrt's printf %.*f: the float to 17 significant digits first, then rounded to places digits with
  // halves going up, so 2.5 gives 3 and 6.335 gives 6.34, the way the number reads
  function exactFixed(x, places) {
    if (x !== x) return "nan";
    if (!isFinite(x)) return x > 0 ? "inf" : "-inf";
    const negative = x < 0 || Object.is(x, -0);
    const a = Math.abs(x);
    let digits;
    if (a === 0) digits = "0".repeat(places + 1);
    else {
      const view = new DataView(new ArrayBuffer(8));
      view.setFloat64(0, a);
      const hi = view.getUint32(0);
      const lo = view.getUint32(4);
      const e = (hi >>> 20) & 0x7ff;
      let m = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
      let shift = -1074;
      if (e !== 0) {
        m |= 1n << 52n;
        shift = e - 1075;
      }
      // a is m * 2^shift. q is it times 10^k, rounded, with exactly 17 digits
      const roundTimesTen = (k) => {
        let num = m, den = 1n;
        if (shift >= 0) num <<= BigInt(shift);
        else den <<= BigInt(-shift);
        if (k >= 0) num *= 10n ** BigInt(k);
        else den *= 10n ** BigInt(-k);
        let q = num / den;
        const r2 = (num % den) * 2n;
        if (r2 > den || (r2 === den && q % 2n === 1n)) q += 1n;
        return q;
      };
      let power = Math.floor(Math.log10(a));
      let q = roundTimesTen(16 - power);
      while (q >= 10n ** 17n) q = roundTimesTen(16 - ++power);
      while (q < 10n ** 16n) q = roundTimesTen(16 - --power);
      // Now a is close to q * 10^(power - 16); round that to places digits, halves up
      const k = power - 16 + places;
      let r;
      if (k >= 0) r = q * 10n ** BigInt(k);
      else {
        const d = 10n ** BigInt(-k);
        r = (q + d / 2n) / d;
      }
      digits = r.toString().padStart(places + 1, "0");
    }
    if (places > 0) digits = digits.slice(0, -places) + "." + digits.slice(-places);
    return (negative ? "-" : "") + digits;
  }

  // --- The stand-ins for Windows functions ---

  // Each takes the call's inputs (ints, floats or bools) and the machine: memory, disk, io and so on
  const W = {};
  const add = (dll, names) => {
    for (const [name, fn] of Object.entries(names)) W[dll + "|" + name] = fn;
  };
  const i64 = (m, place, value) => m.mem.poke("i64", place, 0, typeof value === "bigint" ? value : BigInt(Math.round(value)));
  const now100ns = () => BigInt(Date.now()) * 10000n + FILETIME_1970;

  add("msvcrt.dll", {
    sqrt: (m, x) => Math.sqrt(x),
    sin: (m, x) => Math.sin(x),
    cos: (m, x) => Math.cos(x),
    tan: (m, x) => Math.tan(x),
    atan2: (m, y, x) => Math.atan2(y, x),
    pow: (m, a, b) => Math.pow(a, b),
    fabs: (m, x) => Math.abs(x),
    floor: (m, x) => Math.floor(x),
    ceil: (m, x) => Math.ceil(x),
    exp: (m, x) => Math.exp(x),
    log: (m, x) => Math.log(x),
    log10: (m, x) => Math.log10(x),
    fmod: (m, a, b) => a % b,
    asin: (m, x) => Math.asin(x),
    acos: (m, x) => Math.acos(x),
    atan: (m, x) => Math.atan(x),
    // Only the one format text.jamo uses: %.*f with the float given as its bits
    _snprintf(m, buffer, size, format, places, bits) {
      const f = m.mem.text(format, 4);
      if (f !== "%.*f") m.fail("the playground's _snprintf only knows %.*f");
      const view = new DataView(new ArrayBuffer(8));
      view.setBigInt64(0, BigInt(bits), true);
      const out = exactFixed(view.getFloat64(0, true), Number(places));
      if (out.length > Number(size)) return -1;
      m.mem.put(buffer, out);
      if (out.length < Number(size)) m.mem.poke("u8", buffer, out.length, 0);
      return out.length;
    },
  });

  add("kernel32.dll", {
    // --- Time ---
    QueryPerformanceCounter(m, place) {
      i64(m, place, Math.round(performance.now() * (TICKS_PER_SECOND / 1000)) + m.counterStart);
      return true;
    },
    QueryPerformanceFrequency(m, place) {
      i64(m, place, TICKS_PER_SECOND);
      return true;
    },
    Sleep(m, ms) {
      return m.sleep(Number(ms));
    },
    GetCurrentProcess: () => -1,
    GetCurrentProcessId: (m) => m.processId,
    GetProcessTimes(m, process, created, ended, kernel, user) {
      const ran = BigInt(Math.round((performance.now() - m.started) * 10000));
      i64(m, created, now100ns() - ran);
      i64(m, ended, 0n);
      i64(m, kernel, 0n);
      i64(m, user, ran);
      return true;
    },
    GetSystemTimePreciseAsFileTime(m, place) {
      i64(m, place, now100ns() + BigInt(Math.round((performance.now() % 1) * 10000)));
    },
    GetSystemTimeAsFileTime(m, place) {
      i64(m, place, now100ns());
    },
    GetLocalTime(m, place) {
      const d = new Date();
      const parts = [d.getFullYear(), d.getMonth() + 1, d.getDay(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()];
      parts.forEach((v, i) => m.mem.poke("u16", place, i * 2, v));
    },
    GetTickCount64: () => Math.round(performance.now()),
    // --- The console ---
    GetStdHandle: (m, which) => [-10, -11, -12].includes(Number(which)) ? 100 - Number(which) : INVALID_HANDLE,
    GetConsoleMode(m, console, place) {
      if (Number(console) !== 111 && Number(console) !== 112) return false;
      m.mem.poke("i32", place, 0, m.consoleMode);
      return true;
    },
    SetConsoleMode(m, console, mode) {
      m.consoleMode = Number(mode);
      return true;
    },
    ExitProcess(m, code) {
      throw new JamoExit(Number(code));
    },
    // --- Files ---
    GetCurrentDirectoryW: (m, size, place) => {
      if (Number(size) <= CURRENT_FOLDER.length) return CURRENT_FOLDER.length + 1;
      return m.mem.writeWide(place, CURRENT_FOLDER, Number(size));
    },
    GetFullPathNameW: (m, name, size, place) => {
      const full = m.disk.full(m.mem.readWide(name));
      if (Number(size) <= full.length) return full.length + 1;
      return m.mem.writeWide(place, full, Number(size));
    },
    GetFileAttributesW(m, name) {
      const path = m.mem.readWide(name);
      if (m.disk.isFolder(path)) return FILE_ATTRIBUTE_DIRECTORY;
      if (m.disk.isFile(path)) return FILE_ATTRIBUTE_NORMAL;
      return -1;
    },
    GetFileAttributesExW(m, name, level, data) {
      const path = m.mem.readWide(name);
      const folder = m.disk.isFolder(path);
      const file = m.disk.read(path);
      if (!folder && file === null) return false;
      const size = folder ? 0 : file.length;
      m.mem.poke("i32", data, 0, folder ? FILE_ATTRIBUTE_DIRECTORY : FILE_ATTRIBUTE_NORMAL);
      m.mem.poke("i32", data, 28, Math.floor(size / 4294967296));
      m.mem.poke("i32", data, 32, size % 4294967296);
      return true;
    },
    CreateDirectoryW: (m, name) => m.disk.makeFolder(m.mem.readWide(name)),
    RemoveDirectoryW: (m, name) => m.disk.removeFolder(m.mem.readWide(name)),
    DeleteFileW: (m, name) => m.disk.remove(m.mem.readWide(name)),
    CopyFileW(m, from, to, failIfThere) {
      const data = m.disk.read(m.mem.readWide(from));
      const target = m.mem.readWide(to);
      if (data === null || (failIfThere && m.disk.isFile(target))) return false;
      return m.disk.write(target, data);
    },
    MoveFileExW(m, from, to) {
      const source = m.mem.readWide(from);
      const target = m.mem.readWide(to);
      const data = m.disk.read(source);
      if (data === null) {
        // A folder moves with everything in it
        if (!m.disk.isFolder(source) || m.disk.isFolder(target) || m.disk.isFile(target)) return false;
        const fromKey = m.disk.key(source);
        const toFull = m.disk.full(target);
        if (!m.disk.makeFolder(target)) return false;
        for (const [k, v] of [...m.disk.files]) {
          if (!k.startsWith(fromKey + "\\")) continue;
          m.disk.files.delete(k);
          const name = toFull + v.name.slice(fromKey.length);
          m.disk.files.set(lower(name), Object.assign({}, v, { name }));
        }
        for (const [k, v] of [...m.disk.folders]) {
          if (!k.startsWith(fromKey + "\\")) continue;
          m.disk.folders.delete(k);
          const name = toFull + v.slice(fromKey.length);
          m.disk.folders.set(lower(name), name);
        }
        m.disk.folders.delete(fromKey);
        return true;
      }
      if (m.disk.isFolder(target) || !m.disk.write(target, data)) return false;
      if (m.disk.key(source) !== m.disk.key(target)) m.disk.remove(source);
      return true;
    },
    FindFirstFileW(m, pattern, data) {
      const path = m.mem.readWide(pattern).replace(/\//g, "\\");
      const cut = path.lastIndexOf("\\");
      const folder = cut < 0 ? "." : path.slice(0, cut) || "\\";
      const match = path.slice(cut + 1);
      if (!m.disk.isFolder(folder)) return INVALID_HANDLE;
      const wanted = new RegExp("^" + match.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$", "i");
      const found = [{ name: ".", folder: true, size: 0 }, { name: "..", folder: true, size: 0 }].concat(m.disk.inside(m.disk.key(folder))).filter((f) => wanted.test(f.name));
      if (found.length === 0) return INVALID_HANDLE;
      const handle = m.newHandle({ find: found, at: 0 });
      W["kernel32.dll|FindNextFileW"](m, handle, data);
      return handle;
    },
    FindNextFileW(m, handle, data) {
      const h = m.handles.get(Number(handle));
      if (!h || !h.find || h.at >= h.find.length) return false;
      const f = h.find[h.at++];
      for (let i = 0; i < 592; i += 8) m.mem.poke("i64", data, i, 0);
      m.mem.poke("i32", data, 0, f.folder ? FILE_ATTRIBUTE_DIRECTORY : FILE_ATTRIBUTE_NORMAL);
      m.mem.poke("i32", data, 28, Math.floor(f.size / 4294967296));
      m.mem.poke("i32", data, 32, f.size % 4294967296);
      m.mem.writeWide(Number(data) + 44, f.name, 260);
      return true;
    },
    FindClose: (m, handle) => m.handles.delete(Number(handle)),
    CreateFileW(m, name, access, share, security, how) {
      const path = m.mem.readWide(name);
      how = Number(how);
      // GENERIC_WRITE, FILE_WRITE_DATA or GENERIC_ALL write where the file is at; FILE_APPEND_DATA alone writes at the end
      const bits = Number(access);
      const writing = (bits & (0x40000000 | 0x10000000 | 2 | 4)) !== 0;
      const append = (bits & 4) !== 0 && (bits & (0x40000000 | 0x10000000 | 2)) === 0;
      if (m.disk.isFolder(path)) return INVALID_HANDLE;
      let data = m.disk.read(path);
      // 1 makes a new file, 2 always makes one, 3 opens one that's there, 4 opens or makes one, 5 empties one
      if ((how === 1 && data !== null) || ((how === 3 || how === 5) && data === null)) return INVALID_HANDLE;
      if (how === 2 || how === 5 || data === null) {
        if (!m.disk.write(path, "")) return INVALID_HANDLE;
        data = "";
      }
      return m.newHandle({ path, at: 0, writing, append });
    },
    GetFileSizeEx(m, handle, place) {
      const h = m.handles.get(Number(handle));
      if (!h || h.path === undefined) return false;
      i64(m, place, m.disk.read(h.path).length);
      return true;
    },
    ReadFile(m, handle, data, size, done) {
      const h = m.handles.get(Number(handle));
      if (!h || h.path === undefined) return false;
      const text = m.disk.read(h.path) || "";
      const part = text.slice(h.at, h.at + Number(size));
      m.mem.put(data, part);
      h.at += part.length;
      if (Number(done) !== 0) m.mem.poke("i32", done, 0, part.length);
      return true;
    },
    WriteFile(m, handle, data, size, written) {
      const n = Number(size);
      const text = m.mem.text(data, n);
      if (Number(handle) === 111) m.out(text);
      else if (Number(handle) === 112) m.out(text, true);
      else {
        const h = m.handles.get(Number(handle));
        if (!h || h.path === undefined || !h.writing) return false;
        const old = m.disk.read(h.path) || "";
        if (h.append) h.at = old.length;
        m.disk.write(h.path, old.slice(0, h.at) + text + old.slice(h.at + n));
        h.at += n;
      }
      if (Number(written) !== 0) m.mem.poke("i32", written, 0, n);
      return true;
    },
    CloseHandle: (m, handle) => m.handles.delete(Number(handle)),
  });

  function windowsHas(dll, name) {
    return Object.prototype.hasOwnProperty.call(W, dll.toLowerCase() + "|" + name);
  }

  // The machine one run uses: its memory, disk, open handles and callbacks
  function newMachine(io, fail) {
    const m = {
      mem: new Memory(fail),
      disk: io.disk || new Disk(),
      handles: new Map(),
      nextHandle: HANDLE_START,
      callbacks: [],
      consoleMode: 3,
      processId: 4000 + Math.floor(Math.random() * 60000),
      counterStart: Math.floor(Math.random() * 1e9),
      started: performance.now(),
      fail,
      out: io.out,
      screen: null,
      lastBreath: performance.now(),
      sleep(ms) {
        io.flush();
        if (io.canWait) {
          m.lastBreath = performance.now();
          // Even Sleep(0) lets the page in, so keys and frames keep moving
          return ms > 0 ? new Promise((done) => setTimeout(done, ms)) : breathe();
        }
        if (!(ms > 0)) return;
        if (io.sleep) return io.sleep(ms);
        try {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
        } catch (e) {
          const until = performance.now() + ms;
          while (performance.now() < until) {
            // Waits without a way to pause, so it keeps the clock honest
          }
        }
      },
      newHandle(h) {
        const handle = (m.nextHandle += 4);
        m.handles.set(handle, h);
        return handle;
      },
      // Lets the page in now and then, for programs that never sleep: a Promise when it's time, otherwise nothing
      breatheSometimes() {
        if (!io.canWait || performance.now() - m.lastBreath < 30) return undefined;
        m.lastBreath = performance.now();
        io.flush();
        return breathe();
      },
    };
    if (io.canWait && J.Screen) m.screen = new J.Screen(m, io.screen || {});
    return m;
  }

  // The quickest way to let other work in: a message to ourselves, which isn't slowed down like nested timers
  let breatheChannel = null;
  const breathers = [];
  function breathe() {
    if (typeof MessageChannel === "undefined") return new Promise((done) => setTimeout(done, 0));
    if (!breatheChannel) {
      breatheChannel = new MessageChannel();
      breatheChannel.port1.onmessage = () => breathers.shift()();
    }
    return new Promise((done) => {
      breathers.push(done);
      breatheChannel.port2.postMessage(0);
    });
  }

  // A Jamo function for one extern: Windows takes i32 inputs as their low 32 bits and f32 ones rounded to 32 bits
  function externFunction(machine, fn, inputNarrow, answerNarrow, answerKind) {
    const stand = W[fn.dll.toLowerCase() + "|" + fn.name];
    return function () {
      const args = [machine];
      for (let i = 0; i < arguments.length; i++) {
        let v = arguments[i];
        if (inputNarrow[i] === "i32") v = typeof v === "bigint" ? Number(BigInt.asIntN(32, v)) : v | 0;
        else if (inputNarrow[i] === "f32") v = Math.fround(v);
        args.push(v);
      }
      const answer = stand.apply(null, args);
      if (answer && typeof answer.then === "function") return answer.then(shape);
      return shape(answer);
    };
    function shape(answer) {
      if (answerKind === "nothing") return undefined;
      if (answerKind === "bool") return !!answer;
      if (answerKind === "float") return answerNarrow === "f32" ? Math.fround(answer) : +answer;
      if (answer === undefined || answer === null) answer = 0;
      if (typeof answer === "boolean") answer = answer ? 1 : 0;
      if (answerNarrow === "i32") return typeof answer === "bigint" ? Number(BigInt.asIntN(32, answer)) : answer | 0;
      return answer;
    }
  }

  Object.assign(J, { Memory, Disk, newMachine, externFunction, windowsHas, exactFixed, JamoStop, JamoExit, CALLBACK_START, MEMORY_START, addWindows: add, breathe });
})();
