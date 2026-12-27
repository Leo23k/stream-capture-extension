const sessions = new Map();
let tabRecording;
let lastTabMessage = "Sẵn sàng.";

function elapsedSeconds(session) {
  const end = session.pausedAt || Date.now();
  return Math.max(0, Math.floor((end - session.startedAt - session.totalPausedMs) / 1000));
}

function tabStatus() {
  const session = tabRecording;
  return {
    ok: true,
    tabCapture: Boolean(session),
    recording: session?.recorder.state === "recording",
    paused: session?.recorder.state === "paused",
    finalizing: Boolean(session?.finalizing),
    startedAt: session?.startedAt,
    stopAt: session?.stopAt,
    elapsedSeconds: session ? elapsedSeconds(session) : 0,
    sessionId: session?.sessionId,
    tabId: session?.tabId,
    frameId: session?.frameId,
    message: session ? session.message : lastTabMessage
  };
}

function updateTabIndicator(state, session) {
  chrome.runtime.sendMessage({
    type: "capture:indicator",
    tabId: session.tabId,
    state,
    startedAt: session.startedAt,
    elapsedSeconds: elapsedSeconds(session)
  }).catch(() => {});
  if (state === "recording") {
    clearInterval(session.indicatorTimer);
    session.indicatorTimer = setInterval(() => updateTabIndicator("recording", session), 1000);
  } else {
    clearInterval(session.indicatorTimer);
  }
}

async function saveSession(session, durationMs) {
  if (!session.parts.length) throw new Error("Không thu được dữ liệu video.");
  let blob = new Blob(session.parts, { type: session.mimeType });
  if (session.mimeType.includes("mp4")) blob = await fixMp4Duration(blob, Number(durationMs));
  const url = URL.createObjectURL(blob);
  const result = await chrome.runtime.sendMessage({
    type: "download",
    url,
    filename: session.filename,
    folder: session.folder
  });
  if (!result?.ok) {
    URL.revokeObjectURL(url);
    throw new Error(result?.error || "Không thể bắt đầu tải tệp.");
  }
}

function armTabAutoStop(session) {
  clearTimeout(session.autoStopTimer);
  if (session.stopAt) {
    session.autoStopTimer = setTimeout(() => stopTabRecording(session), Math.max(0, session.stopAt - Date.now()));
  }
}

function pauseTabRecording(session, message) {
  if (session.recorder.state !== "recording" || session.finalizing) return false;
  session.recorder.pause();
  session.pausedAt = Date.now();
  clearTimeout(session.autoStopTimer);
  session.message = message;
  updateTabIndicator("paused", session);
  return true;
}

function resumeTabRecording(session) {
  if (session.recorder.state !== "paused" || session.finalizing) return false;
  session.totalPausedMs += Date.now() - session.pausedAt;
  if (session.stopAt) session.stopAt += Date.now() - session.pausedAt;
  session.pausedAt = undefined;
  session.recorder.resume();
  session.message = "Đang ghi toàn bộ thẻ.";
  updateTabIndicator("recording", session);
  armTabAutoStop(session);
  return true;
}

function stopTabRecording(session) {
  if (!session || !["recording", "paused"].includes(session.recorder.state)) return false;
  session.finalizing = true;
  session.message = "Đang lưu video…";
  clearTimeout(session.autoStopTimer);
  updateTabIndicator("saving", session);
  session.recorder.stop();
  return true;
}

async function startTabRecording(message) {
  if (tabRecording) throw new Error("Một bản ghi toàn thẻ đang chạy.");
  if (typeof message.streamId !== "string" || !message.streamId || !Number.isInteger(message.tabId)) {
    throw new Error("Không nhận được luồng của thẻ hiện tại.");
  }
  const durationMs = Number(message.durationMs) || 0;
  if (durationMs && (!Number.isFinite(durationMs) || durationMs < 60_000 || durationMs > 86_400_000)) {
    throw new Error("Thời lượng hẹn giờ phải từ 1 phút đến 24 giờ.");
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: message.streamId } },
    video: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: message.streamId } }
  });
  let audioContext;
  let session;
  try {
    if (stream.getAudioTracks().length) {
      audioContext = new AudioContext();
      audioContext.createMediaStreamSource(stream).connect(audioContext.destination);
      await audioContext.resume();
    }

    const mimeTypes = [
      "video/mp4;codecs=avc3.640034,mp4a.40.2",
      "video/mp4",
      "video/webm;codecs=vp9,opus",
      "video/webm;codecs=vp8,opus",
      "video/webm"
    ];
    let recorder;
    for (const mimeType of mimeTypes) {
      if (!MediaRecorder.isTypeSupported(mimeType)) continue;
      try {
        recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 8_000_000, audioBitsPerSecond: 192_000 });
        break;
      } catch (error) {
        if (error.name !== "NotSupportedError") throw error;
      }
    }
    if (!recorder) throw new Error("Trình duyệt không hỗ trợ ghi MP4 hoặc WebM.");

    const mimeType = recorder.mimeType || "video/webm";
    const extension = mimeType.includes("mp4") ? "mp4" : "webm";
    const title = String(message.title || "video")
      .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "-")
      .replace(/\s+/g, " ")
      .replace(/[. ]+$/g, "")
      .trim()
      .slice(0, 100) || "video";
    const now = new Date();
    const pad = value => String(value).padStart(2, "0");
    const timestamp = `${pad(now.getDate())}-${pad(now.getMonth() + 1)}-${now.getFullYear()}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
    session = {
      sessionId: crypto.randomUUID(),
      tabId: message.tabId,
      frameId: message.frameId,
      recorder,
      stream,
      audioContext,
      mimeType,
      filename: `${title} ${timestamp}.${extension}`,
      folder: String(message.folder || ""),
      parts: [],
      startedAt: Date.now(),
      totalPausedMs: 0,
      message: "Đang ghi toàn bộ thẻ."
    };
    if (durationMs) session.stopAt = session.startedAt + durationMs;
    sessions.set(session.sessionId, session);
    tabRecording = session;

    recorder.addEventListener("dataavailable", event => {
      if (event.data.size) session.parts.push(event.data);
    });
    recorder.addEventListener("stop", async () => {
      session.finalizing = true;
      clearTimeout(session.autoStopTimer);
      updateTabIndicator("saving", session);
      try {
        await saveSession(session, elapsedSeconds(session) * 1000);
        lastTabMessage = `Đã lưu ${session.filename}`;
      } catch (error) {
        lastTabMessage = `Lưu thất bại: ${error.message}`;
      } finally {
        updateTabIndicator("idle", session);
        session.stream.getTracks().forEach(track => track.stop());
        await session.audioContext?.close().catch(() => {});
        sessions.delete(session.sessionId);
        if (tabRecording === session) tabRecording = undefined;
      }
    }, { once: true });
    recorder.start();
    updateTabIndicator("recording", session);
    armTabAutoStop(session);
    return { ok: true, sessionId: session.sessionId, startedAt: session.startedAt, stopAt: session.stopAt };
  } catch (error) {
    stream.getTracks().forEach(track => track.stop());
    await audioContext?.close().catch(() => {});
    if (session) {
      sessions.delete(session.sessionId);
      if (tabRecording === session) tabRecording = undefined;
    }
    throw error;
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "capture:tab-playback") {
    const session = tabRecording;
    if (session && sender.tab?.id === session.tabId && message.sessionId === session.sessionId) {
      if (message.state === "waiting" || message.state === "pause") {
        pauseTabRecording(session, "Live đang gián đoạn; bản ghi đã tạm dừng. Nhấn tiếp tục khi live phát lại.");
      } else if (message.state === "playing" && session.recorder.state === "paused") {
        session.message = "Live đã phát lại. Nhấn tiếp tục ghi để quay tiếp.";
      }
    }
    sendResponse({ ok: true });
    return;
  }
  if (!message?.type?.startsWith("recording:")) return;

  (async () => {
    const { type, sessionId } = message;

    if (type === "recording:start") {
      if (typeof sessionId !== "string" || !sessionId || !/^video\/(mp4|webm)/.test(String(message.mimeType))) {
        throw new Error("Phiên ghi không hợp lệ.");
      }
      sessions.set(sessionId, {
        mimeType: message.mimeType,
        filename: String(message.filename || "video.webm"),
        folder: String(message.folder || ""),
        parts: []
      });
    } else if (type === "recording:chunk") {
      const session = sessions.get(sessionId);
      if (!session) throw new Error("Không tìm thấy phiên ghi.");
      const bytes = Uint8Array.from(atob(message.data), character => character.charCodeAt(0));
      session.parts.push(bytes);
    } else if (type === "recording:cancel") {
      sessions.delete(sessionId);
    } else if (type === "recording:revoke") {
      URL.revokeObjectURL(message.url);
    } else if (type === "recording:finish") {
      const session = sessions.get(sessionId);
      if (!session) throw new Error("Không tìm thấy phiên ghi.");
      await saveSession(session, Number(message.durationMs));
      sessions.delete(sessionId);
    } else if (type === "recording:tab-start") {
      sendResponse(await startTabRecording(message));
      return;
    } else if (type === "recording:tab-status") {
      sendResponse(tabStatus());
      return;
    } else if (type === "recording:tab-stop") {
      if (!stopTabRecording(tabRecording)) throw new Error("Không có bản ghi toàn thẻ đang chạy.");
      sendResponse({ ok: true });
      return;
    } else if (type === "recording:tab-resume") {
      if (!resumeTabRecording(tabRecording)) throw new Error("Bản ghi toàn thẻ hiện không tạm dừng.");
      sendResponse({ ok: true, startedAt: tabRecording.startedAt, stopAt: tabRecording.stopAt });
      return;
    }

    sendResponse({ ok: true });
  })().catch(error => sendResponse({ ok: false, error: error.message }));

  return true;
});
