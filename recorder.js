(() => {
  if (globalThis.__streamCaptureInstalled) return;
  globalThis.__streamCaptureInstalled = true;

  let recording;
  let lastStatus = "Sẵn sàng.";
  const tabPlaybackWatchers = new Map();

  function updateIndicator(state, current = recording) {
    chrome.runtime.sendMessage({
      type: "capture:indicator",
      state,
      startedAt: current?.startedAt,
      elapsedSeconds: current ? elapsedSeconds(current) : 0
    }).catch(() => {});
  }

  function elapsedSeconds(current) {
    const end = current.pausedAt || Date.now();
    return Math.max(0, Math.floor((end - current.startedAt - current.totalPausedMs) / 1000));
  }

  function renderControls(current) {
    if (!current.controls) return;
    const paused = current.recorder.state === "paused";
    const total = elapsedSeconds(current);
    const hours = String(Math.floor(total / 3600)).padStart(2, "0");
    const minutes = String(Math.floor(total / 60) % 60).padStart(2, "0");
    const seconds = String(total % 60).padStart(2, "0");
    current.controls.clock.textContent = current.finalizing ? "Đang lưu" : `${paused ? "Tạm dừng" : "REC"} ${hours}:${minutes}:${seconds}`;
    current.controls.toggle.textContent = paused ? "▶" : "Ⅱ";
    current.controls.toggle.title = paused ? "Tiếp tục ghi" : "Tạm dừng ghi";
    current.controls.toggle.setAttribute("aria-label", current.controls.toggle.title);
    current.controls.toggle.disabled = current.finalizing;
    current.controls.stop.disabled = current.finalizing;
  }

  function createControls(current) {
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:2147483647";
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `<style>
      .bar{display:flex;align-items:center;gap:8px;padding:7px 9px;border-radius:10px;background:#18212beF;color:white;font:600 13px/1.2 system-ui,sans-serif;box-shadow:0 3px 14px #0006;cursor:move;touch-action:none;user-select:none}
      .clock{min-width:112px;font-variant-numeric:tabular-nums;cursor:grab}
      button{width:30px;height:30px;border:0;border-radius:7px;background:#ffffff20;color:white;font:700 16px system-ui;cursor:pointer;touch-action:manipulation}
      button:hover{background:#ffffff38}button.stop{color:#ff8585}button:disabled{opacity:.5;cursor:default}
    </style><div class="bar"><span class="clock"></span><button class="toggle"></button><button class="stop" title="Dừng và lưu" aria-label="Dừng và lưu">■</button></div>`;
    current.controls = {
      host,
      clock: root.querySelector(".clock"),
      toggle: root.querySelector(".toggle"),
      stop: root.querySelector(".stop")
    };
    const keepVisible = () => {
      if (!host.style.left) return;
      const rect = host.getBoundingClientRect();
      host.style.left = `${Math.max(0, Math.min(window.innerWidth - host.offsetWidth, rect.left))}px`;
      host.style.top = `${Math.max(0, Math.min(window.innerHeight - host.offsetHeight, rect.top))}px`;
    };
    current.controls.resizeHandler = keepVisible;
    window.addEventListener("resize", keepVisible);
    const bar = root.querySelector(".bar");
    let drag;
    bar.addEventListener("pointerdown", event => {
      if (event.target.closest("button") || event.button !== 0) return;
      const rect = host.getBoundingClientRect();
      drag = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      host.style.left = `${rect.left}px`;
      host.style.top = `${rect.top}px`;
      host.style.right = "auto";
      host.style.bottom = "auto";
      bar.setPointerCapture(event.pointerId);
      event.preventDefault();
    });
    bar.addEventListener("pointermove", event => {
      if (!drag) return;
      const left = Math.max(0, Math.min(window.innerWidth - host.offsetWidth, event.clientX - drag.x));
      const top = Math.max(0, Math.min(window.innerHeight - host.offsetHeight, event.clientY - drag.y));
      host.style.left = `${left}px`;
      host.style.top = `${top}px`;
    });
    bar.addEventListener("pointerup", () => { drag = undefined; });
    bar.addEventListener("pointercancel", () => { drag = undefined; });
    current.controls.toggle.addEventListener("click", () => toggleRecording(current));
    current.controls.stop.addEventListener("click", () => stopRecording(current, "Đang lưu video."));
    document.documentElement.append(host);
    renderControls(current);
  }

  function armAutoStop(current) {
    clearTimeout(current.autoStopTimer);
    if (current.stopAt) {
      current.autoStopTimer = setTimeout(() => {
        stopRecording(current, "Hết giờ hẹn; đang lưu video.");
      }, Math.max(0, current.stopAt - Date.now()));
    }
  }

  function pauseRecording(current) {
    if (current.recorder.state !== "recording" || current.finalizing) return false;
    current.recorder.pause();
    current.pausedAt = Date.now();
    clearInterval(current.indicatorTimer);
    clearInterval(current.controlsTimer);
    clearTimeout(current.autoStopTimer);
    updateIndicator("paused", current);
    renderControls(current);
    return true;
  }

  function resumeRecording(current) {
    if (current.recorder.state !== "paused" || current.finalizing) return false;
    const pausedFor = Date.now() - current.pausedAt;
    current.totalPausedMs += pausedFor;
    if (current.stopAt) current.stopAt += pausedFor;
    current.pausedAt = undefined;
    current.autoPaused = false;
    current.recorder.resume();
    updateIndicator("recording", current);
    current.indicatorTimer = setInterval(() => updateIndicator("recording", current), 1000);
    current.controlsTimer = setInterval(() => renderControls(current), 1000);
    armAutoStop(current);
    lastStatus = "Đang ghi video.";
    renderControls(current);
    return true;
  }

  function pauseForPlayback(current) {
    if (current.finalizing) return;
    current.autoPaused = true;
    if (pauseRecording(current) || current.recorder.state === "paused") {
      lastStatus = "Live đang gián đoạn; bản ghi đã tạm dừng. Nhấn tiếp tục khi live phát lại.";
    }
  }

  function toggleRecording(current) {
    if (current.recorder.state === "recording") {
      pauseRecording(current);
      lastStatus = "Đã tạm dừng.";
    } else if (resumeRecording(current)) {
      return;
    }
    renderControls(current);
  }

  function removePlaybackListeners(current) {
    if (!current.video || !current.playbackHandlers) return;
    for (const [event, handler] of Object.entries(current.playbackHandlers)) {
      current.video.removeEventListener(event, handler);
    }
  }

  function findVideo() {
    return [...document.querySelectorAll("video")]
      .filter(video => {
        const rect = video.getBoundingClientRect();
        return video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth && video.videoHeight && rect.width && rect.height;
      })
      .sort((a, b) => {
        const first = a.getBoundingClientRect();
        const second = b.getBoundingClientRect();
        return second.width * second.height - first.width * first.height;
      })[0];
  }

  function watchTabPlayback(sessionId) {
    if (tabPlaybackWatchers.has(sessionId)) return true;
    const video = findVideo();
    if (!video) return false;
    const notify = state => chrome.runtime.sendMessage({
      type: "capture:tab-playback",
      sessionId,
      state
    }).catch(() => {});
    const handlers = {
      waiting: () => notify("waiting"),
      pause: () => notify("pause"),
      playing: () => notify("playing")
    };
    for (const [event, handler] of Object.entries(handlers)) video.addEventListener(event, handler);
    tabPlaybackWatchers.set(sessionId, { video, handlers });
    return true;
  }

  function unwatchTabPlayback(sessionId) {
    const watcher = tabPlaybackWatchers.get(sessionId);
    if (!watcher) return;
    for (const [event, handler] of Object.entries(watcher.handlers)) {
      watcher.video.removeEventListener(event, handler);
    }
    tabPlaybackWatchers.delete(sessionId);
  }

  function replyError(error) {
    lastStatus = error.message || String(error);
    return { ok: false, error: lastStatus };
  }

  async function readAsBase64(blob) {
    const reader = new FileReader();
    return new Promise((resolve, reject) => {
      reader.onload = () => resolve(String(reader.result).split(",", 2)[1]);
      reader.onerror = () => reject(reader.error || new Error("Could not read recorded data."));
      reader.readAsDataURL(blob);
    });
  }

  async function sendBlob(current, blob) {
    const maxPartSize = 8 * 1024 * 1024;
    for (let offset = 0; offset < blob.size; offset += maxPartSize) {
      const data = await readAsBase64(blob.slice(offset, offset + maxPartSize));
      const result = await chrome.runtime.sendMessage({
        type: "recording:chunk",
        sessionId: current.sessionId,
        data
      });
      if (!result?.ok) throw new Error(result?.error || "Could not save a video chunk.");
    }
  }

  async function finish(current) {
    current.finalizing = true;
    clearInterval(current.indicatorTimer);
    clearInterval(current.controlsTimer);
    clearTimeout(current.autoStopTimer);
    updateIndicator("saving", current);
    try {
      await current.sendQueue;
      if (current.transferError) throw current.transferError;
      const result = await chrome.runtime.sendMessage({
        type: "recording:finish",
        sessionId: current.sessionId,
        durationMs: elapsedSeconds(current) * 1000
      });
      if (!result?.ok) throw new Error(result?.error || "Không thể hoàn tất tệp video.");
      const reason = current.recorderError?.message || (current.unexpectedStop ? "Trình ghi tự kết thúc." : "");
      lastStatus = reason ? `${reason} Đã lưu phần video ghi được: ${current.filename}` : `Đã lưu ${current.filename}`;
    } catch (error) {
      await chrome.runtime.sendMessage({ type: "recording:cancel", sessionId: current.sessionId }).catch(() => {});
      lastStatus = `Lưu thất bại: ${error.message}`;
    } finally {
      removePlaybackListeners(current);
      window.removeEventListener("resize", current.controls?.resizeHandler);
      current.controls?.host.remove();
      if (recording === current) recording = undefined;
      updateIndicator("idle", current);
    }
  }

  function stopRecording(current, message) {
    if (!current || !["recording", "paused"].includes(current.recorder.state)) return false;
    current.finalizing = true;
    clearInterval(current.indicatorTimer);
    clearInterval(current.controlsTimer);
    clearTimeout(current.autoStopTimer);
    updateIndicator("saving", current);
    lastStatus = message;
    renderControls(current);
    current.recorder.stop();
    return true;
  }

  async function start(options = {}) {
    if (recording) return { ok: false, error: "A recording is already active in this frame." };
    const durationMs = Number(options.durationMs) || 0;
    if (durationMs && (!Number.isFinite(durationMs) || durationMs < 60_000 || durationMs > 86_400_000)) {
      return replyError(new Error("Thời lượng hẹn giờ phải từ 1 phút đến 24 giờ."));
    }

    const video = findVideo();
    if (!video) return replyError(new Error("Chưa tìm thấy video đang phát."));
    const capture = video.captureStream || video.mozCaptureStream;
    if (!capture) return replyError(new Error("Trình duyệt không hỗ trợ thu video này."));

    let stream;
    let current;
    try {
      try {
        stream = capture.call(video);
      } catch (error) {
        const result = replyError(error);
        if (error.name === "SecurityError" || /cross-origin/i.test(error.message || "")) {
          result.tabCaptureFallback = true;
        }
        return result;
      }
      const sessionId = crypto.randomUUID();
      const videoBitsPerSecond = Math.min(40_000_000, Math.max(4_000_000, video.videoWidth * video.videoHeight * 5));
      const mimeTypes = [
        "video/mp4;codecs=avc3.640034,mp4a.40.2",
        "video/mp4",
        "video/webm;codecs=vp9,opus",
        "video/webm;codecs=vp8,opus",
        "video/webm"
      ];
      let recorder;
      let selectedMimeType;
      for (const mimeType of mimeTypes) {
        if (!MediaRecorder.isTypeSupported(mimeType)) continue;
        try {
          recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond, audioBitsPerSecond: 192_000 });
          selectedMimeType = mimeType;
          break;
        } catch (error) {
          if (error.name !== "NotSupportedError") throw error;
        }
      }
      if (!recorder) throw new Error("Trình duyệt không hỗ trợ ghi MP4 hoặc WebM.");
      const outputType = recorder.mimeType || selectedMimeType;
      const extension = outputType.includes("mp4") ? "mp4" : "webm";
      const now = new Date();
      const pad = value => String(value).padStart(2, "0");
      const title = document.title
        .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "-")
        .replace(/\s+/g, " ")
        .replace(/[. ]+$/g, "")
        .trim()
        .slice(0, 100) || "video";
      const timestamp = `${pad(now.getDate())}-${pad(now.getMonth() + 1)}-${now.getFullYear()}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
      const filename = `${title} ${timestamp}.${extension}`;
      const prepared = await chrome.runtime.sendMessage({ type: "prepare" });
      if (!prepared?.ok) throw new Error(prepared?.error || "Không thể chuẩn bị trình ghi.");
      const session = await chrome.runtime.sendMessage({
        type: "recording:start",
        sessionId,
        mimeType: outputType,
        filename,
        folder: String(options.folder || "")
      });
      if (!session?.ok) throw new Error(session?.error || "Không thể bắt đầu ghi.");

      current = { recorder, sessionId, filename, startedAt: Date.now(), sendQueue: Promise.resolve() };
      current.totalPausedMs = 0;
      current.video = video;
      current.playbackHandlers = {
        waiting: () => pauseForPlayback(current),
        pause: () => pauseForPlayback(current),
        playing: () => {
          if (!current.autoPaused || current.recorder.state !== "paused") return;
          lastStatus = "Live đã phát lại. Nhấn tiếp tục ghi để quay tiếp.";
        }
      };
      for (const [event, handler] of Object.entries(current.playbackHandlers)) {
        video.addEventListener(event, handler);
      }
      if (durationMs) current.stopAt = current.startedAt + durationMs;
      recorder.addEventListener("dataavailable", event => {
        if (!event.data.size) return;
        current.sendQueue = current.sendQueue.then(() => sendBlob(current, event.data)).catch(error => {
          current.transferError = error;
        });
      });
      recorder.addEventListener("stop", () => {
        current.unexpectedStop = !current.finalizing;
        finish(current);
      }, { once: true });
      recorder.addEventListener("error", event => {
        current.recorderError = event.error || new Error("Trình ghi video gặp lỗi.");
        current.finalizing = true;
        clearInterval(current.indicatorTimer);
        clearInterval(current.controlsTimer);
        clearTimeout(current.autoStopTimer);
        lastStatus = `${current.recorderError.message} Đang lưu phần đã quay.`;
        updateIndicator("saving", current);
        renderControls(current);
        if (recorder.state === "recording") recorder.stop();
      }, { once: true });

      recording = current;
      recorder.start();
      lastStatus = "Đang ghi video.";
      updateIndicator("recording", current);
      current.indicatorTimer = setInterval(() => updateIndicator("recording", current), 1000);
      createControls(current);
      current.controlsTimer = setInterval(() => renderControls(current), 1000);
      armAutoStop(current);
      return { ok: true, startedAt: current.startedAt, stopAt: current.stopAt };
    } catch (error) {
      if (current) {
        clearInterval(current.indicatorTimer);
        clearInterval(current.controlsTimer);
        removePlaybackListeners(current);
        window.removeEventListener("resize", current.controls?.resizeHandler);
        current.controls?.host.remove();
        if (recording === current) recording = undefined;
        await chrome.runtime.sendMessage({ type: "recording:cancel", sessionId: current.sessionId }).catch(() => {});
      }
      return replyError(error);
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "capture:status") {
      sendResponse({
        recording: recording?.recorder.state === "recording",
        paused: recording?.recorder.state === "paused",
        finalizing: Boolean(recording?.finalizing),
        startedAt: recording?.startedAt,
        stopAt: recording?.stopAt,
        elapsedSeconds: recording ? elapsedSeconds(recording) : 0,
        message: lastStatus
      });
    } else if (message?.type === "capture:start") {
      start(message).then(sendResponse, error => sendResponse(replyError(error)));
      return true;
    } else if (message?.type === "capture:stop") {
      if (!recording || !["recording", "paused"].includes(recording.recorder.state)) {
        sendResponse({ ok: false, error: "Không có bản ghi nào đang chạy." });
      } else {
        stopRecording(recording, "Đang lưu video.");
        sendResponse({ ok: true });
      }
    } else if (message?.type === "capture:resume") {
      if (!recording || !resumeRecording(recording)) {
        sendResponse({ ok: false, error: "Bản ghi hiện không tạm dừng." });
      } else {
        sendResponse({ ok: true, startedAt: recording.startedAt, stopAt: recording.stopAt });
      }
    } else if (message?.type === "capture:tab-watch") {
      sendResponse({ ok: watchTabPlayback(message.sessionId) });
    } else if (message?.type === "capture:tab-unwatch") {
      unwatchTabPlayback(message.sessionId);
      sendResponse({ ok: true });
    }
  });
})();
