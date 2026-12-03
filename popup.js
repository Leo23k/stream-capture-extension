const button = document.querySelector("#toggle");
const status = document.querySelector("#status");
const settingsPanel = document.querySelector("#settings");
const timerEnabledInput = document.querySelector("#timer-enabled");
const timerOptions = document.querySelector("#timer-options");
const durationInput = document.querySelector("#duration");
const folderInput = document.querySelector("#folder");
let tabId;
let activeFrameId;
let frames = [];
let isRecording = false;
let isFinalizing = false;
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
    status.textContent = stopAt
      ? `Tự lưu sau ${hours}:${minutes}:${seconds}`
      : `Đang ghi video • ${hours}:${minutes}:${seconds}`;
  };
  update();
  popupTimer = setInterval(update, 1000);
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
    const active = statuses.find(item => item?.recording || item?.paused || item?.finalizing);
    if (active) {
      activeFrameId = active.frameId;
      isRecording = active.recording || active.paused;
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
        status.textContent = `Đã tạm dừng • ${hours}:${minutes}:${seconds}`;
      }
      button.textContent = isFinalizing ? "Đang lưu…" : "Dừng ghi";
      button.disabled = isFinalizing;
      if (isFinalizing) setTimeout(inspect, 1000);
      return;
    }

    isRecording = false;
    isFinalizing = false;
    stopPopupTimer();
    activeFrameId = undefined;
    const recent = statuses.find(item => item?.message && item.message !== "Sẵn sàng.");
    status.textContent = recent?.message || "Sẵn sàng. Bấm bắt đầu để tìm video trong thẻ này.";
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
      const result = await chrome.tabs.sendMessage(tabId, { type: "capture:stop" }, { frameId: activeFrameId });
      if (!result?.ok) throw new Error(result?.error || "Could not stop the recording.");
      stopPopupTimer();
      isFinalizing = true;
      status.textContent = "Đang lưu video…";
      button.textContent = "Đang lưu…";
    } else {
      const durationMinutes = timerEnabledInput.checked ? Number(durationInput.value) : 0;
      if (timerEnabledInput.checked && (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 1440)) {
        throw new Error("Thời lượng phải từ 1 đến 1440 phút.");
      }
      const candidates = await withTimeout(chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: () => {
          const videos = [...document.querySelectorAll("video")]
            .filter(video => video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth && video.videoHeight)
            .filter(video => {
              const rect = video.getBoundingClientRect();
              return rect.width && rect.height;
            });
          const video = videos.sort((a, b) => {
            const first = a.getBoundingClientRect();
            const second = b.getBoundingClientRect();
            return second.width * second.height - first.width * first.height;
          })[0];
          if (!video) return null;
          const rect = video.getBoundingClientRect();
          return { score: rect.width * rect.height };
        }
      }), 4000, "Tìm video quá lâu. Hãy thử lại.");
      const best = candidates.filter(frame => frame.result?.score).sort((a, b) => b.result.score - a.result.score)[0];
      if (!best) throw new Error("Chưa tìm thấy video đang phát.");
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
      if (!result?.ok) throw new Error(result?.error || "Could not start recording.");
      activeFrameId = best.frameId;
      isRecording = true;
      showRecordingTime(result.startedAt || Date.now(), result.stopAt);
      button.textContent = "Dừng ghi";
    }
  } catch (error) {
    status.textContent = error.message || "Không thể điều khiển bản ghi.";
  } finally {
    if (!isFinalizing) button.disabled = false;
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
