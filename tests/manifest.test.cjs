const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));

test("extension package is MV3 and keeps access to the active tab", () => {
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual([...manifest.permissions].sort(), ["activeTab", "downloads", "offscreen", "scripting", "storage"]);
  assert.equal(manifest.host_permissions, undefined);
  assert.equal(manifest.action.default_popup, "popup.html");

  for (const file of ["background.js", "offscreen.html", "offscreen.js", "popup.html", "popup.js", "recorder.js", "icons/icon-16.png", "icons/recording-16.png"]) {
    assert.ok(fs.existsSync(path.join(root, file)), `${file} must be included`);
  }
});

test("timer stays below the record button and in-tab controls can pause or resume", () => {
  const popup = fs.readFileSync(path.join(root, "popup.html"), "utf8");
  const recorder = fs.readFileSync(path.join(root, "recorder.js"), "utf8");
  assert.ok(popup.indexOf('id="toggle"') < popup.indexOf('id="timer-enabled"'));
  assert.match(recorder, /recorder\.pause\(\)/);
  assert.match(recorder, /recorder\.resume\(\)/);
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
});

