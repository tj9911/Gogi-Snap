const pending = new Map();
const editor = chrome.runtime.getURL("crop.html");
const actionTitle = "Gogi Snap · แคปทั้งหน้า";
const chunkSize = 512 * 1024;
const maxSide = 32767;
const maxPixels = 64_000_000;
const overlap = 48;
const captureInterval = 600;
let busy = false;
let lastCapture = 0;

class CaptureError extends Error {}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function stitch(tab, checkActive) {
  let documentId;
  let started = false;
  let output;

  async function run(command, ...args) {
    const [frame] = await chrome.scripting.executeScript({
      target: {tabId: tab.id, documentIds: [documentId]},
      func: (command, args) => globalThis.gogiSnapPage(command, ...args),
      args: [command, args]
    });
    if (!frame?.result) throw new CaptureError("ติดต่อหน้าเว็บไม่ได้ หน้าอาจถูกโหลดใหม่");
    if (frame.result.error) throw new CaptureError(frame.result.error);
    return frame.result;
  }

  try {
    const [frame] = await chrome.scripting.executeScript({
      target: {tabId: tab.id},
      files: ["page-capture.js"]
    }).catch(() => {
      throw new CaptureError("Chrome ไม่อนุญาตให้เลื่อนแคปหน้านี้ ลองเปิดหน้าเว็บ HTTP หรือ HTTPS ทั่วไป");
    });
    documentId = frame?.documentId;
    if (!documentId) throw new CaptureError("เปิดหน้าเว็บใหม่แล้วลองอีกครั้ง");
    started = true;
    await checkActive();
    const initial = await run("start");
    const {width, height, viewWidth, viewHeight, dpr} = initial;
    const fullWidth = Math.round(width * dpr);
    const fullHeight = Math.round(height * dpr);
    const tileWidth = Math.round(viewWidth * dpr);
    const tileHeight = Math.round(viewHeight * dpr);
    if (fullWidth < 1 || fullHeight < 1) throw new CaptureError("หน้าเว็บไม่มีพื้นที่ให้แคป");
    if (Math.max(fullWidth, fullHeight) > maxSide || fullWidth * fullHeight > maxPixels) {
      throw new CaptureError("หน้าใหญ่เกินขนาดภาพที่รองรับ ลองลดการซูมของ Chrome แล้วแคปใหม่");
    }
    const columns = 1 + Math.ceil(Math.max(0, width - viewWidth) / Math.max(1, viewWidth - overlap));
    const rows = 1 + Math.ceil(Math.max(0, height - viewHeight) / Math.max(1, viewHeight - overlap));
    if (columns * rows > 100) throw new CaptureError("หน้านี้ต้องแคปหลายช่วงเกินขีดจำกัด ลองขยายหน้าต่างหรือลดการซูมของ Chrome");

    output = new OffscreenCanvas(fullWidth, fullHeight);
    const context = output.getContext("2d", {alpha: false});
    if (!context) throw new CaptureError("หน่วยความจำไม่พอสำหรับต่อภาพขนาดนี้");
    function verify(state) {
      if (state.width !== width || state.height !== height ||
          state.viewWidth !== viewWidth || state.viewHeight !== viewHeight ||
          state.dpr !== dpr || state.scale !== 1) {
        throw new CaptureError("ขนาดหน้าเว็บเปลี่ยนระหว่างแคป รอให้หน้าโหลดเสร็จแล้วลองอีกครั้ง");
      }
    }

    let coveredY = 0;
    while (coveredY < fullHeight) {
      let coveredX = 0;
      let rowEnd;
      let rowStart;
      while (coveredX < fullWidth) {
        const overlapX = Math.min(overlap, Math.floor(viewWidth / 3));
        const overlapY = Math.min(overlap, Math.floor(viewHeight / 3));
        const x = coveredX ? Math.floor(coveredX / dpr) - overlapX : 0;
        const y = coveredY ? Math.floor(coveredY / dpr) - overlapY : 0;

        await wait(Math.max(0, captureInterval - (Date.now() - lastCapture)));
        await checkActive();
        const position = await run("move", x, y, coveredX === 0 && coveredY === 0);
        verify(position);
        await checkActive();
        lastCapture = Date.now();
        const data = await chrome.tabs.captureVisibleTab(tab.windowId, {format: "png"});
        await checkActive();
        const after = await run("measure");
        verify(after);
        if (after.x !== position.x || after.y !== position.y) {
          throw new CaptureError("หน้าเว็บเลื่อนระหว่างแคป กรุณารอให้แคปเสร็จก่อนเลื่อนหน้า");
        }

        const bitmap = await createImageBitmap(await (await fetch(data)).blob());
        try {
          const left = Math.round(position.x * dpr);
          const top = Math.round(position.y * dpr);
          // Viewport dimensions exclude the document scrollbars.
          if (tileWidth > bitmap.width + 1 || tileHeight > bitmap.height + 1) {
            throw new CaptureError("ขนาดภาพจาก Chrome ไม่ตรงกับพื้นที่หน้าเว็บ");
          }
          const right = Math.min(fullWidth, left + Math.min(tileWidth, bitmap.width));
          const bottom = Math.min(fullHeight, top + Math.min(tileHeight, bitmap.height));
          if (left < 0 || top < 0 || left > coveredX || top > coveredY ||
              right <= coveredX || bottom <= coveredY ||
              (rowStart !== undefined && (top !== rowStart || bottom < rowEnd))) {
            throw new CaptureError("เลื่อนแคปต่อไม่ได้หรือพบช่องว่างระหว่างภาพ");
          }
          rowStart ??= top;
          rowEnd ??= bottom;
          const copyWidth = right - coveredX;
          const copyHeight = rowEnd - coveredY;
          context.drawImage(bitmap, coveredX - left, coveredY - top, copyWidth, copyHeight,
            coveredX, coveredY, copyWidth, copyHeight);
          coveredX = right;
        } finally {
          bitmap.close();
        }
      }
      coveredY = rowEnd;
      await chrome.action.setBadgeText({tabId: tab.id, text: Math.floor(100 * coveredY / fullHeight) + "%"});
    }

    await checkActive();
    verify(await run("measure"));
  } finally {
    if (started) {
      try {
        await run("finish");
      } catch (error) {
        // The page-side timer also restores the page if the worker stops responding.
        throw new CaptureError("ยืนยันการคืนตำแหน่งเลื่อนเดิมไม่ได้ อาจมีการเปลี่ยนหน้าระหว่างแคป", {cause: error});
      }
    }
  }
  return output.convertToBlob({type: "image/png"});
}

chrome.action.onClicked.addListener(async tab => {
  if (busy || tab.id == null || tab.windowId == null) return;
  busy = true;
  let switched = false;
  let token;
  const onActivated = info => {
    if (info.windowId === tab.windowId && info.tabId !== tab.id) switched = true;
  };
  chrome.tabs.onActivated.addListener(onActivated);
  async function checkActive() {
    const [active] = await chrome.tabs.query({active: true, windowId: tab.windowId});
    if (switched || active?.id !== tab.id) {
      throw new CaptureError("มีการสลับแท็บระหว่างแคป กลับไปที่หน้าเว็บแล้วลองอีกครั้ง");
    }
  }
  try {
    await chrome.action.setBadgeBackgroundColor({tabId: tab.id, color: "#216650"});
    await chrome.action.setBadgeText({tabId: tab.id, text: "…"});
    const png = await stitch(tab, checkActive);
    await checkActive();
    token = crypto.randomUUID();
    const expires = Date.now() + 120_000;
    pending.set(token, {png, expires});
    setTimeout(() => pending.delete(token), 120_000);
    await chrome.action.setBadgeText({tabId: tab.id, text: ""});
    await chrome.action.setTitle({tabId: tab.id, title: actionTitle});
    await chrome.tabs.create({url: editor + "#" + token, windowId: tab.windowId, index: tab.index + 1});
  } catch (error) {
    if (token) pending.delete(token);
    const detail = error instanceof CaptureError ? error.message : "Chrome หยุดการแคปหรือประมวลผลภาพไม่ได้ ลองโหลดหน้าใหม่แล้วแคปอีกครั้ง";
    await chrome.action.setBadgeBackgroundColor({tabId: tab.id, color: "#a53149"}).catch(() => {});
    await chrome.action.setBadgeText({tabId: tab.id, text: "!"}).catch(() => {});
    await chrome.action.setTitle({tabId: tab.id, title: "Gogi Snap · " + detail}).catch(() => {});
    await chrome.tabs.create({
      url: editor + "#error=" + encodeURIComponent(detail),
      windowId: tab.windowId,
      index: tab.index + 1,
      active: !switched
    }).catch(() => {});
  } finally {
    chrome.tabs.onActivated.removeListener(onActivated);
    busy = false;
  }
});

// Send the PNG in small blocks through the existing editor handoff.
chrome.runtime.onMessage.addListener((message, sender, send) => {
  if (message?.type !== "gogi-capture" || typeof message.token !== "string" ||
      sender.id !== chrome.runtime.id || sender.url?.split("#")[0] !== editor ||
      sender.frameId !== 0) return;
  const shot = pending.get(message.token);
  if (!shot || Date.now() >= shot.expires) {
    send(null);
    return;
  }
  if (message.done) {
    pending.delete(message.token);
    send(true);
    return;
  }
  if (message.offset === undefined) {
    send({size: shot.png.size, chunkSize});
    return;
  }
  const {offset} = message;
  if (!Number.isInteger(offset) || offset < 0 || offset >= shot.png.size) {
    send(null);
    return;
  }
  shot.png.slice(offset, offset + chunkSize).arrayBuffer().then(buffer => {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 8192) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }
    send(btoa(binary));
  }).catch(() => send(null));
  return true;
});
