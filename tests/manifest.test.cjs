const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));

test("extension package is MV3 and keeps access to the active tab", () => {
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual([...manifest.permissions].sort(), ["activeTab", "downloads", "offscreen", "scripting", "storage", "tabCapture"]);
  assert.equal(manifest.host_permissions, undefined);
  assert.deepEqual(manifest.optional_host_permissions, ["http://*/*", "https://*/*"]);
  assert.equal(manifest.action.default_popup, "popup.html");

  for (const file of ["background.js", "offscreen.html", "offscreen.js", "mp4.js", "popup.html", "popup.js", "recorder.js", "icons/icon-16.png", "icons/recording-16.png"]) {
    assert.ok(fs.existsSync(path.join(root, file)), `${file} must be included`);
  }
});

test("timer stays below the record button and in-tab controls can pause or resume", () => {
  const popup = fs.readFileSync(path.join(root, "popup.html"), "utf8");
  const popupScript = fs.readFileSync(path.join(root, "popup.js"), "utf8");
  const recorder = fs.readFileSync(path.join(root, "recorder.js"), "utf8");
  assert.ok(popup.indexOf('id="toggle"') < popup.indexOf('id="timer-enabled"'));
  assert.match(recorder, /recorder\.pause\(\)/);
  assert.match(recorder, /recorder\.resume\(\)/);
  assert.match(recorder, /waiting: \(\) => pauseForPlayback\(current\)/);
  assert.match(recorder, /playing: \(\) =>/);
  assert.match(recorder, /message\?\.type === "capture:resume"/);
  assert.match(popupScript, /type: "capture:resume"/);
  assert.match(popup, /id="resume"/);
  assert.match(recorder, /attachShadow/);
  assert.match(recorder, /crypto\.randomUUID\(\)/);
  assert.match(recorder, /videoBitsPerSecond/);
  assert.match(recorder, /recorder\.start\(\);/);
  assert.match(recorder, /current\.recorderError = event\.error/);
  assert.match(recorder, /current\.unexpectedStop = !current\.finalizing/);
  assert.match(recorder, /Đã lưu phần video ghi được/);
  assert.match(recorder, /window\.addEventListener\("resize", keepVisible\)/);
  assert.match(recorder, /avc3\.640034/);
  assert.match(recorder, /selectedMimeType = mimeType/);
  assert.match(recorder, /const outputType = recorder\.mimeType \|\| selectedMimeType/);
  assert.match(recorder, /durationMs: elapsedSeconds\(current\) \* 1000/);
});

test("cross-origin embedded players require an explicit optional-origin grant", () => {
  const popup = fs.readFileSync(path.join(root, "popup.js"), "utf8");
  assert.match(popup, /chrome\.permissions\.request\(\{ origins \}\)/);
  assert.match(popup, /pendingFrameOrigins = await discoverEmbeddedOrigins\(\)/);
  assert.match(popup, /Cho phép video nhúng/);
});

test("direct downloads are limited to ordinary video file URLs", () => {
  const popup = fs.readFileSync(path.join(root, "popup.js"), "utf8");
  const background = fs.readFileSync(path.join(root, "background.js"), "utf8");
  assert.match(fs.readFileSync(path.join(root, "popup.html"), "utf8"), /id="download"/);
  assert.match(popup, /type: "download:source"/);
  assert.match(popup, /performance\.getEntriesByType\("resource"\)/);
  assert.match(popup, /ownSources/);
  assert.match(background, /download:source/);
  assert.match(background, /mp4\|m4v\|mov\|webm/);
});

test("MP4 duration metadata is filled in without copying the media payload", async () => {
  const source = fs.readFileSync(path.join(root, "mp4.js"), "utf8");
  const context = { Blob, DataView, Uint8Array, BigInt, Number, Math };
  context.globalThis = context;
  vm.runInNewContext(source, context);

  const box = (type, payload) => {
    const bytes = new Uint8Array(8 + payload.length);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, bytes.length);
    bytes.set([...type].map(char => char.charCodeAt(0)), 4);
    bytes.set(payload, 8);
    return bytes;
  };
  const fullBox = (type, length, timescaleOffset) => {
    const payload = new Uint8Array(length);
    new DataView(payload.buffer).setUint32(timescaleOffset, type === "mdhd" ? 48_000 : 1_000);
    return box(type, payload);
  };
  const join = (...arrays) => {
    const result = new Uint8Array(arrays.reduce((sum, item) => sum + item.length, 0));
    let offset = 0;
    for (const item of arrays) { result.set(item, offset); offset += item.length; }
    return result;
  };
  const mdhd = fullBox("mdhd", 20, 12);
  const tkhd = fullBox("tkhd", 24, 12);
  const mvhd = fullBox("mvhd", 20, 12);
  const media = box("mdia", mdhd);
  const track = box("trak", join(tkhd, media));
  const moov = box("moov", join(mvhd, track));
  const input = new Blob([box("ftyp", new Uint8Array(8)), moov], { type: "video/mp4" });
  const output = await context.fixMp4Duration(input, 3_000);
  const bytes = new Uint8Array(await output.arrayBuffer());
  const durationFields = [];
  const scan = (start, end) => {
    for (let offset = start; offset + 8 <= end;) {
      const view = new DataView(bytes.buffer);
      const size = view.getUint32(offset);
      const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
      if (type === "mvhd") durationFields.push(view.getUint32(offset + 8 + 16));
      if (type === "tkhd") durationFields.push(view.getUint32(offset + 8 + 20));
      if (type === "mdhd") durationFields.push(view.getUint32(offset + 8 + 16));
      if (["moov", "trak", "mdia"].includes(type)) scan(offset + 8, offset + size);
      offset += size;
    }
  };
  scan(0, bytes.length);
  assert.deepEqual(durationFields, [3_000, 3_000, 144_000]);
});
