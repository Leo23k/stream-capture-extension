(() => {
  function boxes(bytes, start, end, visit) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = start;
    while (offset + 8 <= end) {
      const size32 = view.getUint32(offset);
      const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
      let size = size32;
      let headerSize = 8;
      if (size32 === 1) {
        if (offset + 16 > end) break;
        const largeSize = view.getBigUint64(offset + 8);
        if (largeSize > BigInt(Number.MAX_SAFE_INTEGER)) break;
        size = Number(largeSize);
        headerSize = 16;
      } else if (size32 === 0) {
        size = end - offset;
      }
      if (size < headerSize || offset + size > end) break;
      if (visit({ type, start: offset, end: offset + size, payload: offset + headerSize })) return;
      offset += size;
    }
  }

  function setDuration(bytes, box, durationMs, movieTimescale) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const version = bytes[box.payload];
    let field;
    let timescale;
    let wide;
    if (box.type === "mvhd" || box.type === "mdhd") {
      field = box.payload + (version === 1 ? 24 : 16);
      timescale = view.getUint32(box.payload + (version === 1 ? 20 : 12));
      wide = version === 1;
    } else if (box.type === "tkhd") {
      field = box.payload + (version === 1 ? 28 : 20);
      timescale = movieTimescale;
      wide = version === 1;
    } else if (box.type === "mehd") {
      field = box.payload + 4;
      timescale = movieTimescale;
      wide = version === 1;
    } else {
      return;
    }
    if (!timescale || field + (wide ? 8 : 4) > box.end) return;
    const duration = Math.max(0, Math.round(durationMs * timescale / 1000));
    if (wide) view.setBigUint64(field, BigInt(duration));
    else view.setUint32(field, Math.min(0xffffffff, duration));
  }

  function patchMoov(bytes, durationMs) {
    let movieTimescale = 1000;
    const childBoxes = (parent, callback) => boxes(bytes, parent.payload, parent.end, callback);
    boxes(bytes, 0, bytes.length, root => {
      if (root.type !== "moov") return;
      childBoxes(root, child => {
        if (child.type === "mvhd") {
          const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
          movieTimescale = view.getUint32(child.payload + (bytes[child.payload] === 1 ? 20 : 12)) || 1000;
          setDuration(bytes, child, durationMs, movieTimescale);
        } else if (child.type === "trak") {
          childBoxes(child, trakChild => {
            if (trakChild.type === "tkhd") setDuration(bytes, trakChild, durationMs, movieTimescale);
            if (trakChild.type === "mdia") childBoxes(trakChild, mdiaChild => {
              if (mdiaChild.type === "mdhd") setDuration(bytes, mdiaChild, durationMs, movieTimescale);
            });
          });
        } else if (child.type === "mvex") {
          childBoxes(child, fragmentChild => setDuration(bytes, fragmentChild, durationMs, movieTimescale));
        }
      });
    });
    return bytes;
  }

  async function fixMp4Duration(blob, durationMs) {
    if (!blob.type.includes("mp4") || !Number.isFinite(durationMs) || durationMs <= 0) return blob;
    let offset = 0;
    while (offset + 8 <= blob.size) {
      if (offset + 16 > blob.size) return blob;
      const header = new DataView(await blob.slice(offset, offset + 16).arrayBuffer());
      const size32 = header.getUint32(0);
      const type = String.fromCharCode(...new Uint8Array(header.buffer, 4, 4));
      let size = size32;
      let headerSize = 8;
      if (size32 === 1) {
        size = Number(header.getBigUint64(8));
        headerSize = 16;
      } else if (size32 === 0) {
        size = blob.size - offset;
      }
      if (!Number.isSafeInteger(size) || size < headerSize || offset + size > blob.size) return blob;
      if (type === "moov") {
        const moov = new Uint8Array(await blob.slice(offset, offset + size).arrayBuffer());
        patchMoov(moov, durationMs);
        return new Blob([blob.slice(0, offset), moov, blob.slice(offset + size)], { type: blob.type });
      }
      offset += size;
    }
    return blob;
  }

  globalThis.fixMp4Duration = fixMp4Duration;
})();
