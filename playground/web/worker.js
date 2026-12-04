// The playground's runner. It lives in a Web Worker, after the jamo_*.js files, so a program that never ends
// can be stopped without freezing the page. Messages to the page: out (printed bytes), warn, done.
// files come in as [path, bytes] pairs and go back the same way, so a program's saved files are there next run.
"use strict";
const MOST_OUTPUT = 4 * 1024 * 1024;

class TooMuchOutput extends Error {}

self.onmessage = (message) => {
  const { source, stdin, fileName, files } = message.data;
  const started = performance.now();
  const compiled = JamoLang.compile(source, fileName);
  if (!compiled.ok) {
    postMessage({ type: "done", compileErrors: compiled.errors, ms: performance.now() - started });
    return;
  }
  if (compiled.warnings) postMessage({ type: "warn", text: compiled.warnings });
  let printed = 0;
  const disk = new JamoLang.Disk();
  for (const [path, data] of files || []) disk.write(JamoLang.toBytes(path), data);
  const filesNow = () => disk.list().map((f) => [JamoLang.fromBytes(f.path), f.data]);
  const ranFrom = performance.now();
  try {
    const result = JamoLang.run(compiled, {
      stdin,
      disk,
      flushMs: 40,
      write(bytes) {
        printed += bytes.length;
        postMessage({ type: "out", bytes });
        if (printed > MOST_OUTPUT) throw new TooMuchOutput();
      },
    });
    postMessage({ type: "done", exitCode: result.exitCode, error: result.error, ms: performance.now() - ranFrom, files: filesNow() });
  } catch (e) {
    if (e instanceof TooMuchOutput) postMessage({ type: "done", exitCode: 1, error: "", stoppedFor: "it printed more than 4 MB", ms: performance.now() - ranFrom, files: filesNow() });
    else postMessage({ type: "done", exitCode: 1, error: "", crash: String(e && e.stack ? e.stack : e), ms: performance.now() - ranFrom });
  }
};
