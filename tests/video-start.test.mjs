import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { loadFunctions } from "./source-functions.mjs";

const bundled = fileURLToPath(new URL(`../native/quoti-renderer/vendor/ffmpeg/${process.platform}-${process.arch}/ffmpeg${process.platform === "win32" ? ".exe" : ""}`, import.meta.url));
const ffmpeg = process.env.FFMPEG_PATH || (existsSync(bundled) ? bundled : "ffmpeg");
const available = spawnSync(ffmpeg, ["-version"]).status === 0;
const template = { width: 32, height: 32, mediaRect: { x: 0, y: 0, width: 32, height: 32 } };
const native = loadFunctions("native/quoti-renderer/src/host.mjs", ["buildVideoFilter", "makeEven"]);
const wasm = loadFunctions("src/rendering/video/services/wasm-ffmpeg-render.service.ts", ["buildVideoFilter", "getTemplateInputIndex"]);

function render(filter, delay) {
  const graph = `[0:v]setpts=PTS+${delay}/TB[source];${filter.replace("[0:v]", "[source]")}`;
  const result = spawnSync(ffmpeg, [
    "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=32x32:r=25:d=1",
    "-f", "lavfi", "-i", "color=black@0:s=32x32:r=25:d=1,format=rgba",
    "-filter_complex", graph, "-map", "[v]", "-frames:v", "8", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"
  ]);
  assert.equal(result.status, 0, result.stderr?.toString());
  assert.equal(result.stdout.length, 32 * 32 * 3 * 8);
  return Array.from({ length: 8 }, (_, index) => result.stdout.subarray(index * 3072, (index + 1) * 3072));
}

for (const [engine, filter] of [
  ["native", native.buildVideoFilter(template)],
  ["wasm", wasm.buildVideoFilter({}, template)]
]) {
  for (const delay of [0, 0.04, 0.12]) {
    test(`${engine}: first frame visible, later timestamps preserved (delay ${delay}s)`, { skip: !available && "FFmpeg required" }, () => {
      const frames = render(filter, delay);
      const original = render(filter.replace("setpts='if(eq(N,0),min(0,PTS),PTS)',", ""), delay);
      const firstSourceFrame = Math.round(delay * 25);
      assert.ok(frames[0].some((value) => value > 32), "first frame must contain the source image");
      for (let index = 0; index < firstSourceFrame; index++) {
        assert.deepEqual(frames[index], original[firstSourceFrame], "hold first image until its original timestamp");
      }
      for (let index = firstSourceFrame; index < frames.length; index++) {
        assert.deepEqual(frames[index], original[index], `frame ${index} must retain its timing and content`);
      }
    });
  }
}
