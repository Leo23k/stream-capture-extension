const button = document.querySelector("#toggle");
const resumeButton = document.querySelector("#resume");
const downloadButton = document.querySelector("#download");
const status = document.querySelector("#status");
const settingsPanel = document.querySelector("#settings");
const timerEnabledInput = document.querySelector("#timer-enabled");
const timerOptions = document.querySelector("#timer-options");
const durationInput = document.querySelector("#duration");
const folderInput = document.querySelector("#folder");
let tabId;
let tabTitle = "video";
let activeFrameId;
let frames = [];
let pendingFrameOrigins = [];
let isRecording = false;
let isPaused = false;
let isTabCapture = false;
let isFinalizing = false;
let tabSessionId;
let popupTimer;

function withTimeout(promise, milliseconds, message) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(message)), milliseconds))
  ]);
}

function stopPopupTimer() {
  clearInterval(popupTimer);
  popupTimer = undefined;
}

function showRecordingTime(startedAt, stopAt) {
  stopPopupTimer();
  const update = () => {
    const total = Math.max(0, Math.floor((stopAt ? stopAt - Date.now() : Date.now() - startedAt) / 1000));
    const hours = String(Math.floor(total / 3600)).padStart(2, "0");
    const minutes = String(Math.floor(total / 60) % 60).padStart(2, "0");
    const seconds = String(total % 60).padStart(2, "0");
    status.textContent = isTabCapture
      ? `Đang ghi toàn bộ thẻ • ${hours}:${minutes}:${seconds}`
      : stopAt
        ? `Tự lưu sau ${hours}:${minutes}:${seconds}`
        : `Đang ghi video • ${hours}:${minutes}:${seconds}`;
  };
  update();
  popupTimer = setInterval(update, 1000);
}

async function findVideoFrame() {
  const candidates = await withTimeout(chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: () => {
      const videos = [...document.querySelectorAll("video")]
        .filter(video => video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth && video.videoHeight)
        .map(video => {
          const rect = video.getBoundingClientRect();
          const isDirectFile = value => {
            try {
              const url = new URL(value, location.href);
              return ["http:", "https:"].includes(url.protocol) && /\.(mp4|m4v|mov|webm)$/i.test(url.pathname);
            } catch {
              return false;
            }
          };
          const ownSources = [video.currentSrc, video.src, ...[...video.querySelectorAll("source")].map(source => source.src)]
            .filter(isDirectFile);
          const loadedFiles = performance.getEntriesByType("resource")
            .map(resource => ({ url: resource.name, size: resource.transferSize || resource.encodedBodySize || 0, time: resource.startTime }))
            .filter(resource => isDirectFile(resource.url))
            .sort((a, b) => b.size - a.size || b.time - a.time)
            .map(resource => resource.url);
          return { score: rect.width * rect.height, sources: [...new Set([...ownSources, ...loadedFiles])].slice(0, 20) };
        })
        .filter(video => video.score > 0);
      return videos.sort((a, b) => b.score - a.score)[0] || null;
    }
  }), 4000, "Tìm video quá lâu. Hãy thử lại.");
  return candidates.filter(frame => frame.result?.score).sort((a, b) => b.result.score - a.result.score)[0];
}

async function discoverEmbeddedOrigins() {
  const frameResults = await withTimeout(chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: () => [...document.querySelectorAll("iframe")].flatMap(frame => {
      const rect = frame.getBoundingClientRect();
      if (rect.width < 160 || rect.height < 90) return [];
      try {
        const url = new URL(frame.src, location.href);
        if (!["https:", "http:"].includes(url.protocol) || url.origin === location.origin) return [];
        return [{ origin: `${url.protocol}//${url.hostname}/*`, area: rect.width * rect.height }];
      } catch {
        return [];
      }
    })
  }), 3000, "Không kiểm tra được player nhúng.");
  return [...new Map(frameResults.flatMap(frame => frame.result || [])
    .sort((a, b) => b.area - a.area)
    .map(frame => [frame.origin, frame.origin])).keys()].slice(0, 3);
}

async function inspect() {
  button.disabled = true;
  status.textContent = "Đang kiểm tra thẻ này…";

  try {
    const [tab] = await withTimeout(
      chrome.tabs.query({ active: true, currentWindow: true }),
      2000,
      "Không kiểm tra được thẻ hiện tại. Hãy thử lại."
    );
    tabId = tab?.id;
    tabTitle = tab?.title || "video";
    if (!tabId || !/^https?:/.test(tab.url || "")) {
      status.textContent = "Hãy mở trang có video trong thẻ này.";
      return;
    }

    const injected = await withTimeout(chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ["recorder.js"]
    }), 3000, "Kiểm tra trang quá lâu. Bạn vẫn có thể thử bắt đầu ghi.");
    frames = injected.map(frame => frame.frameId);

    const statuses = await withTimeout(Promise.all(frames.map(async frameId => {
      try {
        return { frameId, ...(await chrome.tabs.sendMessage(tabId, { type: "capture:status" }, { frameId })) };
      } catch {
        return null;
      }
    })), 1500, "Không lấy được trạng thái bản ghi.");
    const tabCapture = await chrome.runtime.sendMessage({ type: "recording:tab-status" }).catch(() => null);
    const active = tabCapture?.tabId === tabId && (tabCapture.recording || tabCapture.paused || tabCapture.finalizing)
      ? tabCapture
      : statuses.find(item => item?.recording || item?.paused || item?.finalizing);
    if (active) {
      activeFrameId = active.frameId;
      isRecording = active.recording || active.paused;
      isPaused = Boolean(active.paused);
      isTabCapture = Boolean(active.tabCapture);
      tabSessionId = active.sessionId;
      isFinalizing = active.finalizing;
      if (isRecording && active.startedAt) showRecordingTime(active.startedAt, active.stopAt);
      else {
        stopPopupTimer();
        status.textContent = active.message;
      }
      if (active.paused) {
        stopPopupTimer();
        const total = active.elapsedSeconds || 0;
        const hours = String(Math.floor(total / 3600)).padStart(2, "0");
        const minutes = String(Math.floor(total / 60) % 60).padStart(2, "0");
        const seconds = String(total % 60).padStart(2, "0");
        status.textContent = `${active.message || "Đã tạm dừng."} • ${hours}:${minutes}:${seconds}`;
      }
      button.textContent = isFinalizing ? "Đang lưu…" : "Dừng ghi";
      button.disabled = isFinalizing;
      resumeButton.hidden = !isPaused || isFinalizing;
      resumeButton.disabled = isFinalizing;
      if (isFinalizing) setTimeout(inspect, 1000);
      return;
    }

    isRecording = false;
    isPaused = false;
    isTabCapture = false;
    isFinalizing = false;
    tabSessionId = undefined;
    resumeButton.hidden = true;
    stopPopupTimer();
    activeFrameId = undefined;
    const recent = statuses.find(item => item?.message && item.message !== "Sẵn sàng.");
    status.textContent = tabCapture?.message && tabCapture.message !== "Sẵn sàng."
      ? tabCapture.message
      : recent?.message || "Sẵn sàng. Bấm bắt đầu để tìm video trong thẻ này.";
    button.textContent = "Bắt đầu ghi";
  } catch (error) {
    status.textContent = error.message || "Không thể truy cập thẻ này.";
  } finally {
    if (!isFinalizing) button.disabled = false;
  }
}

button.addEventListener("click", async () => {
  button.disabled = true;
  try {
    if (isRecording) {
      const result = isTabCapture
        ? await chrome.runtime.sendMessage({ type: "recording:tab-stop" })
        : await chrome.tabs.sendMessage(tabId, { type: "capture:stop" }, { frameId: activeFrameId });
      if (!result?.ok) throw new Error(result?.error || "Could not stop the recording.");
      if (isTabCapture && tabSessionId) {
        await chrome.tabs.sendMessage(tabId, { type: "capture:tab-unwatch", sessionId: tabSessionId }, { frameId: activeFrameId }).catch(() => {});
      }
      stopPopupTimer();
      isFinalizing = true;
      resumeButton.hidden = true;
      status.textContent = "Đang lưu video…";
      button.textContent = "Đang lưu…";
      setTimeout(inspect, 1000);
    } else {
      if (pendingFrameOrigins.length) {
        const origins = pendingFrameOrigins;
        pendingFrameOrigins = [];
        const granted = await chrome.permissions.request({ origins });
        if (!granted) {
          button.textContent = "Bắt đầu ghi";
          throw new Error("Chưa được cấp quyền truy cập player nhúng.");
        }
        button.textContent = "Bắt đầu ghi";
      }
      const durationMinutes = timerEnabledInput.checked ? Number(durationInput.value) : 0;
      if (timerEnabledInput.checked && (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 1440)) {
        throw new Error("Thời lượng phải từ 1 đến 1440 phút.");
      }
      let best = await findVideoFrame();
      if (!best) {
        pendingFrameOrigins = await discoverEmbeddedOrigins();
        if (pendingFrameOrigins.length) {
          button.textContent = "Cho phép video nhúng";
          status.textContent = "Player nằm trong khung nhúng. Bấm nút lần nữa để cấp quyền cho khung video.";
          return;
        }
        throw new Error("Chưa tìm thấy video tương thích. Player có thể dùng iframe không truy cập được hoặc định dạng không hỗ trợ.");
      }
      await withTimeout(chrome.scripting.executeScript({
        target: { tabId, frameIds: [best.frameId] },
        files: ["recorder.js"]
      }), 2000, "Không thể khởi tạo trình ghi trong thẻ.");
      const { saveFolder = "" } = await withTimeout(chrome.storage.local.get("saveFolder"), 1500, "Không đọc được cài đặt lưu tệp.");
      await chrome.storage.local.set({ durationMinutes });
      const result = await chrome.tabs.sendMessage(tabId, {
        type: "capture:start",
        durationMs: Number(durationMinutes) * 60_000,
        folder: saveFolder
      }, { frameId: best.frameId });
      activeFrameId = best.frameId;
      let started = result;
      if (!result?.ok && result.tabCaptureFallback) {
        started = await chrome.runtime.sendMessage({
          type: "capture:tab-start",
          tabId,
          frameId: best.frameId,
          durationMs: Number(durationMinutes) * 60_000,
          folder: saveFolder,
          title: tabTitle
        });
        if (!started?.ok) throw new Error(started?.error || "Không thể ghi toàn bộ thẻ này.");
        isTabCapture = true;
        tabSessionId = started.sessionId;
        await chrome.tabs.sendMessage(tabId, {
          type: "capture:tab-watch",
          sessionId: started.sessionId
        }, { frameId: best.frameId }).catch(() => {});
      } else if (!result?.ok) {
        throw new Error(result?.error || "Could not start recording.");
      } else {
        isTabCapture = false;
      }
      isRecording = true;
      isPaused = false;
      resumeButton.hidden = true;
      showRecordingTime(started.startedAt || Date.now(), started.stopAt);
      button.textContent = "Dừng ghi";
    }
  } catch (error) {
    if (!isRecording && !isFinalizing) button.textContent = "Bắt đầu ghi";
    status.textContent = error.message || "Không thể điều khiển bản ghi.";
  } finally {
    if (!isFinalizing) button.disabled = false;
  }
});

resumeButton.addEventListener("click", async () => {
  resumeButton.disabled = true;
  try {
    const result = isTabCapture
      ? await chrome.runtime.sendMessage({ type: "recording:tab-resume" })
      : await chrome.tabs.sendMessage(tabId, { type: "capture:resume" }, { frameId: activeFrameId });
    if (!result?.ok) throw new Error(result?.error || "Không thể tiếp tục ghi.");
    isPaused = false;
    resumeButton.hidden = true;
    showRecordingTime(result.startedAt || Date.now(), result.stopAt);
  } catch (error) {
    status.textContent = error.message || "Không thể tiếp tục ghi.";
  } finally {
    resumeButton.disabled = false;
  }
});

downloadButton.addEventListener("click", async () => {
  downloadButton.disabled = true;
  try {
    const best = await findVideoFrame();
    if (!best) throw new Error("Chưa tìm thấy video đang phát trong thẻ này.");
    const sources = best.result.sources || [];
    const sourceInfo = sources.map(value => {
      try {
        const source = new URL(value);
        const extension = source.pathname.match(/\.(mp4|m4v|mov|webm)$/i)?.[1]?.toLowerCase();
        return extension && ["http:", "https:"].includes(source.protocol) ? { source, extension } : null;
      } catch {
        return null;
      }
    }).find(Boolean);
    if (!sourceInfo) throw new Error("Không tìm thấy URL tệp video trực tiếp trong trang. Hãy dùng nút ghi với luồng phát này.");
    const { source, extension } = sourceInfo;
    const { saveFolder = "" } = await chrome.storage.local.get("saveFolder");
    const cleanTitle = tabTitle.replace(/[<>:"/\\|?*\u0000-\u001F]/g, "-").replace(/\s+/g, " ").trim().slice(0, 100) || "video";
    const now = new Date();
    const pad = value => String(value).padStart(2, "0");
    const timestamp = `${pad(now.getDate())}-${pad(now.getMonth() + 1)}-${now.getFullYear()}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
    const result = await chrome.runtime.sendMessage({
      type: "download:source",
      url: source.href,
      filename: `${cleanTitle} ${timestamp}.${extension}`,
      folder: saveFolder
    });
    if (!result?.ok) throw new Error(result?.error || "Không thể tải tệp video.");
    status.textContent = "Đã bắt đầu tải video gốc.";
  } catch (error) {
    status.textContent = error.message || "Không thể tải video này.";
  } finally {
    downloadButton.disabled = false;
  }
});

document.querySelector("#settings-toggle").addEventListener("click", () => {
  settingsPanel.hidden = !settingsPanel.hidden;
});

document.querySelector("#save-settings").addEventListener("click", async () => {
  const durationMinutes = timerEnabledInput.checked ? Number(durationInput.value) : 0;
  const saveFolder = folderInput.value.trim().replace(/\\/g, "/");
  if (timerEnabledInput.checked && (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 1440)) {
    status.textContent = "Thời lượng phải từ 1 đến 1440 phút.";
    return;
  }
  if (saveFolder.startsWith("/") || /^[A-Za-z]:/.test(saveFolder) || saveFolder.split("/").some(part => part === "." || part === "..")) {
    status.textContent = "Chỉ nhập đường dẫn tương đối bên trong Downloads.";
    return;
  }
  await chrome.storage.local.set({ durationMinutes, timerEnabled: timerEnabledInput.checked, saveFolder });
  status.textContent = "Đã lưu cài đặt.";
});

timerEnabledInput.addEventListener("change", async () => {
  timerOptions.hidden = !timerEnabledInput.checked;
  if (timerEnabledInput.checked && !durationInput.value) durationInput.value = "60";
  await chrome.storage.local.set({
    timerEnabled: timerEnabledInput.checked,
    durationMinutes: timerEnabledInput.checked ? Number(durationInput.value) : 0
  });
});

async function loadSettings() {
  const { durationMinutes = 60, timerEnabled = false, saveFolder = "" } = await chrome.storage.local.get(["durationMinutes", "timerEnabled", "saveFolder"]);
  durationInput.value = durationMinutes;
  timerEnabledInput.checked = timerEnabled;
  timerOptions.hidden = !timerEnabled;
  folderInput.value = saveFolder;
}

durationInput.addEventListener("change", () => {
  const durationMinutes = Number(durationInput.value);
  if (Number.isInteger(durationMinutes) && durationMinutes >= 1 && durationMinutes <= 1440) {
    chrome.storage.local.set({ durationMinutes });
  }
});

loadSettings().catch(() => {});
inspect();
