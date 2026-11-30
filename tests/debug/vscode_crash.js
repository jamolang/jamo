// Plays VS Code's part on a program that crashes: it must stop on the crash as an exception, then end.
// node vscode_crash.js debug_adapter.js program.jamo jamo.exe
const { spawn } = require("child_process");
const [adapterPath, program, jamo] = process.argv.slice(2);
const adapter = spawn("node", [adapterPath]);
let seq = 1, buf = Buffer.alloc(0); const waiting = [], seen = [];
function send(command, args) { const m = { seq: seq++, type: "request", command, arguments: args }; const b = Buffer.from(JSON.stringify(m)); adapter.stdin.write("Content-Length: " + b.length + "\r\n\r\n"); adapter.stdin.write(b); return new Promise(d => waiting.push({ match: x => x.type === "response" && x.request_seq === m.seq, d })); }
function until(e) { const f = seen.find(x => x.event === e && !x.used); if (f) { f.used = true; return Promise.resolve(f); } return new Promise(d => waiting.push({ match: x => x.event === e, d })); }
adapter.stdout.on("data", c => { buf = Buffer.concat([buf, c]); for (;;) { const h = buf.indexOf("\r\n\r\n"); if (h < 0) return; const n = Number(/Content-Length: (\d+)/.exec(buf.subarray(0, h).toString())[1]); if (buf.length < h + 4 + n) return; const m = JSON.parse(buf.subarray(h + 4, h + 4 + n).toString()); buf = buf.subarray(h + 4 + n); const i = waiting.findIndex(w => w.match(m)); if (i >= 0) { m.used = true; waiting.splice(i, 1)[0].d(m); } seen.push(m); } });
(async () => {
  setTimeout(() => { console.log("TIMED OUT"); process.exit(1); }, 20000);
  await send("initialize", {}); await send("launch", { program, jamoPath: jamo }); await until("initialized");
  await send("configurationDone", {});
  const stop = await until("stopped"); console.log("stopped:", stop.body.reason, "|", stop.body.text);
  const st = await send("stackTrace", { threadId: 1 }); console.log("top:", st.body.stackFrames[0].name, "line", st.body.stackFrames[0].line);
  await send("continue", { threadId: 1 }); const ex = await until("exited"); console.log("exited:", ex.body.exitCode);
  await send("disconnect", {}); process.exit(0);
})();
