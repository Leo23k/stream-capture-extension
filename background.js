const offscreenUrl = chrome.runtime.getURL("offscreen.html");
let creatingOffscreen;

async function ensureOffscreen() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [offscreenUrl]
  });
  if (contexts.length) return;

  if (!creatingOffscreen) {
    creatingOffscreen = chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: ["BLOBS", "USER_MEDIA"],
      justification: "Record the active tab and assemble the video for download."
    }).finally(() => {
      creatingOffscreen = undefined;
    });
  }
  await creatingOffscreen;
}

function formatDuration(total) {
  total = Math.max(0, Math.floor(total));
  const hours = String(Math.floor(total / 3600)).padStart(2, "0");
  const minutes = String(Math.floor(total / 60) % 60).padStart(2, "0");
  const seconds = String(total % 60).padStart(2, "0");
  return `${hours}:${minutes}:${seconds}`;
}

function iconPath(recording) {
  const prefix = recording ? "recording" : "icon";
  return { 16: `icons/${prefix}-16.png`, 32: `icons/${prefix}-32.png`, 48: `icons/${prefix}-48.png`, 128: `icons/${prefix}-128.png` };
}

function normalizeFolder(value) {
  const input = String(value || "").trim().replace(/\\/g, "/");
  if (!input) return "";
  if (input.startsWith("/") || /^[A-Za-z]:/.test(input)) throw new Error("Chỉ nhận đường dẫn tương đối trong Downloads.");
  const parts = input.split("/").filter(Boolean);
  if (!parts.length || parts.some(part => part === "." || part === "..")) throw new Error("Đường dẫn thư mục không hợp lệ.");
  return parts.map(part => part.replace(/[<>:"|?*\u0000-\u001F]/g, "_")).join("/");
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "capture:indicator") {
    const tabId = sender.tab?.id ?? message.tabId;
    if (tabId === undefined) return;

    if (message.state === "recording" && Number.isFinite(message.startedAt)) {
      chrome.action.setBadgeText({ tabId, text: "REC" });
      chrome.action.setBadgeBackgroundColor({ tabId, color: "#c62828" });
      chrome.action.setIcon({ tabId, path: iconPath(true) });
      chrome.action.setTitle({ tabId, title: `Đang ghi • ${formatDuration(message.elapsedSeconds)}` });
    } else if (message.state === "paused" && Number.isFinite(message.startedAt)) {
      chrome.action.setBadgeText({ tabId, text: "PAUS" });
      chrome.action.setBadgeBackgroundColor({ tabId, color: "#687586" });
      chrome.action.setIcon({ tabId, path: iconPath(true) });
      chrome.action.setTitle({ tabId, title: `Đã tạm dừng • ${formatDuration(message.elapsedSeconds)}` });
    } else if (message.state === "saving") {
      chrome.action.setBadgeText({ tabId, text: "SAVE" });
      chrome.action.setBadgeBackgroundColor({ tabId, color: "#a15c00" });
      chrome.action.setIcon({ tabId, path: iconPath(true) });
      chrome.action.setTitle({ tabId, title: "Đang lưu video" });
    } else {
      chrome.action.setBadgeText({ tabId, text: "" });
      chrome.action.setIcon({ tabId, path: iconPath(false) });
      chrome.action.setTitle({ tabId, title: "Ghi luồng" });
    }
    sendResponse({ ok: true });
    return;
  }

  if (message?.type === "prepare") {
    ensureOffscreen().then(
      () => sendResponse({ ok: true }),
      error => sendResponse({ ok: false, error: error.message })
    );
    return true;
  }

  if (message?.type === "capture:tab-start") {
    if (!sender.url?.startsWith(chrome.runtime.getURL("")) || !Number.isInteger(message.tabId)) {
      sendResponse({ ok: false, error: "Yêu cầu ghi thẻ không hợp lệ." });
      return;
    }

    (async () => {
      await ensureOffscreen();
      const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: message.tabId });
      return chrome.runtime.sendMessage({
        type: "recording:tab-start",
        streamId,
        tabId: message.tabId,
        frameId: message.frameId,
        durationMs: message.durationMs,
        folder: message.folder,
        title: message.title
      });
    })().then(sendResponse, error => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message?.type === "download") {
    if (sender.url !== offscreenUrl || !message.url?.startsWith(`blob:${chrome.runtime.getURL("")}`)) {
      sendResponse({ ok: false, error: "Invalid download request." });
      return;
    }

    const filename = String(message.filename || "video.webm").replace(/[\\/:*?"<>|]/g, "_");
    let folder;
    try {
      folder = normalizeFolder(message.folder);
    } catch (error) {
      sendResponse({ ok: false, error: error.message });
      return;
    }
    chrome.downloads.download({ url: message.url, filename: folder ? `${folder}/${filename}` : filename }).then(
      downloadId => sendResponse({ ok: true, downloadId }),
      error => sendResponse({ ok: false, error: error.message })
    );
    return true;
  }

  if (message?.type === "download:source") {
    if (!sender.url?.startsWith(chrome.runtime.getURL(""))) {
      sendResponse({ ok: false, error: "Yêu cầu tải không hợp lệ." });
      return;
    }

    let source;
    let folder;
    try {
      source = new URL(message.url);
      if (!["http:", "https:"].includes(source.protocol) || !/\.(mp4|m4v|mov|webm)$/i.test(source.pathname)) {
        throw new Error("Chỉ tải tệp video MP4, M4V, MOV hoặc WebM trực tiếp.");
      }
      folder = normalizeFolder(message.folder);
    } catch (error) {
      sendResponse({ ok: false, error: error.message || "Địa chỉ video không hợp lệ." });
      return;
    }

    const filename = String(message.filename || "video.mp4").replace(/[\\/:*?"<>|]/g, "_");
    chrome.downloads.download({
      url: source.href,
      filename: folder ? `${folder}/${filename}` : filename,
      conflictAction: "uniquify",
      saveAs: false
    }).then(
      downloadId => sendResponse({ ok: true, downloadId }),
      error => sendResponse({ ok: false, error: error.message })
    );
    return true;
  }
});

chrome.downloads.onChanged.addListener(delta => {
  if (delta.state?.current !== "complete" && delta.state?.current !== "interrupted") return;
  chrome.downloads.search({ id: delta.id }).then(([download]) => {
    if (download?.url?.startsWith(`blob:${chrome.runtime.getURL("")}`)) {
      chrome.runtime.sendMessage({ type: "recording:revoke", url: download.url }).catch(() => {});
    }
  }).catch(() => {});
});
