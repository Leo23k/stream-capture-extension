const sessions = new Map();

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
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
      if (!session.parts.length) throw new Error("Không thu được dữ liệu video.");

      let blob = new Blob(session.parts, { type: session.mimeType });
      if (session.mimeType.includes("mp4")) blob = await fixMp4Duration(blob, Number(message.durationMs));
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
      sessions.delete(sessionId);
    }

    sendResponse({ ok: true });
  })().catch(error => sendResponse({ ok: false, error: error.message }));

  return true;
});
