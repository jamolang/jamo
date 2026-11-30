// Plays VS Code's part: stops inside a function written in place and opens structs and arrays in the Variables panel.
// node vscode_inside.js debug_adapter.js inside.jamo jamo.exe
const { spawn } = require("child_process");
const [adapterPath, program, jamo] = process.argv.slice(2);
const adapter = spawn("node", [adapterPath]);
let seq = 1, buf = Buffer.alloc(0); const waiting = [], seen = [];
function send(command, args) { const m = { seq: seq++, type: "request", command, arguments: args }; const b = Buffer.from(JSON.stringify(m)); adapter.stdin.write("Content-Length: " + b.length + "\r\n\r\n"); adapter.stdin.write(b); return new Promise(d => waiting.push({ match: x => x.type === "response" && x.request_seq === m.seq, d })); }
function until(e) { const f = seen.find(x => x.event === e && !x.used); if (f) { f.used = true; return Promise.resolve(f); } return new Promise(d => waiting.push({ match: x => x.event === e, d })); }
adapter.stdout.on("data", c => { buf = Buffer.concat([buf, c]); for (;;) { const h = buf.indexOf("\r\n\r\n"); if (h < 0) return; const n = Number(/Content-Length: (\d+)/.exec(buf.subarray(0, h).toString())[1]); if (buf.length < h + 4 + n) return; const m = JSON.parse(buf.subarray(h + 4, h + 4 + n).toString()); buf = buf.subarray(h + 4 + n); const i = waiting.findIndex(w => w.match(m)); if (i >= 0) { m.used = true; waiting.splice(i, 1)[0].d(m); } seen.push(m); } });
const show = (vars) => vars.map(v => v.name + "=" + v.value + (v.variablesReference ? "+" : "")).join(", ");
async function open(ref) { return (await send("variables", { variablesReference: ref })).body.variables; }
const named = (vars, name) => vars.find(v => v.name === name);
(async () => {
  setTimeout(() => { console.log("TIMED OUT"); process.exit(1); }, 20000);
  await send("initialize", {}); await send("launch", { program, jamoPath: jamo }); await until("initialized");
  await send("setBreakpoints", { source: { path: program }, breakpoints: [{ line: 18 }] });
  await send("configurationDone", {});
  await until("stopped");
  const inner = await open((await send("scopes", { frameId: 0 })).body.scopes[0].variablesReference);
  console.log("in add:", show(inner));
  const hero = await open(named(inner, "hero").variablesReference);
  console.log("hero:", show(hero));
  console.log("hero.pos:", show(await open(named(hero, "pos").variablesReference)));
  console.log("hero.bag:", show(await open(named(hero, "bag").variablesReference)));
  const outer = await open((await send("scopes", { frameId: 1 })).body.scopes[0].variablesReference);
  const points = await open(named(outer, "points").variablesReference);
  console.log("points:", show(points));
  console.log("points[1]:", show(await open(named(points, "[1]").variablesReference)));
  const y = await send("evaluate", { expression: "hero.pos.y", frameId: 0 });
  console.log("hero.pos.y:", y.body.result, y.body.type);
  const item = await send("evaluate", { expression: "points[0]", frameId: 1 });
  console.log("points[0]:", item.body.result, item.body.variablesReference > 0);
  await send("continue", { threadId: 1 }); const ex = await until("exited"); console.log("exited:", ex.body.exitCode);
  await send("disconnect", {}); process.exit(0);
})();
