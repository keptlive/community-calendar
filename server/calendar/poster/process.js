"use strict";
const { spawn } = require("node:child_process");

// Start a separate process group so a hard deadline stops both the Python worker
// and its active Tesseract child. Release the slot only after the worker closes.
function run(
  command,
  args,
  {
    input = Buffer.alloc(0),
    timeout = 42000,
    maxOutput = 1024 * 1024,
    env = process.env,
  } = {},
) {
  return new Promise((resolve, reject) => {
    const group = process.platform !== "win32";
    const child = spawn(command, args, {
      detached: group,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      env,
    });
    let settled = false,
      failure = null,
      size = 0;
    const chunks = [];
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      error ? reject(error) : resolve(value);
    };
    const kill = () => {
      if (!child.pid) return;
      try {
        if (group) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    };
    const timer = setTimeout(() => {
      failure = Object.assign(new Error("OCR subprocess timeout"), {
        code: "OCR_TIMEOUT",
      });
      kill();
    }, timeout);
    child.stdout.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxOutput) {
        failure = Object.assign(new Error("OCR output limit exceeded"), {
          code: "OCR_OUTPUT_LIMIT",
        });
        kill();
      } else chunks.push(chunk);
    });
    child.stderr.resume();
    child.on("error", () =>
      finish(
        Object.assign(new Error("OCR executable unavailable"), {
          code: "OCR_UNAVAILABLE",
        }),
      ),
    );
    child.on("close", (code) => {
      if (failure) return finish(failure);
      if (code !== 0)
        return finish(
          Object.assign(new Error("OCR subprocess failed"), {
            code: "OCR_FAILED",
          }),
        );
      finish(null, Buffer.concat(chunks));
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}
module.exports = { run };
