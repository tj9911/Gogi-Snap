(() => {
  if (globalThis.gogiSnapPage) return;
  let session;
  const scrollKeys = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End", " "]);

  function measure() {
    const root = document.scrollingElement;
    const viewport = window.visualViewport;
    const viewWidth = viewport?.width ?? root.clientWidth;
    const viewHeight = viewport?.height ?? root.clientHeight;
    return {
      x: window.scrollX, y: window.scrollY,
      width: root.scrollWidth === root.clientWidth ? viewWidth : root.scrollWidth,
      height: root.scrollHeight === root.clientHeight ? viewHeight : root.scrollHeight,
      viewWidth, viewHeight,
      dpr: window.devicePixelRatio, scale: viewport?.scale ?? 1
    };
  }

  function override(element, name, value, changes) {
    const {style} = element;
    changes.push([style, name, style.getPropertyValue(name), style.getPropertyPriority(name), value]);
    style.setProperty(name, value, "important");
  }

  function revert(changes) {
    for (const [style, name, value, priority, override] of changes.reverse()) {
      if (style.getPropertyValue(name) !== override || style.getPropertyPriority(name) !== "important") continue;
      if (value) style.setProperty(name, value, priority);
      else style.removeProperty(name);
    }
  }

  function* elements(root) {
    for (const element of root.querySelectorAll("*")) {
      yield element;
      if (element.shadowRoot) yield* elements(element.shadowRoot);
    }
  }

  function scrollsWithDocument(element) {
    let ancestor = element.parentElement ?? element.getRootNode().host;
    while (ancestor && ancestor !== document.scrollingElement && ancestor !== document.documentElement) {
      const {overflowY, overflowX} = getComputedStyle(ancestor);
      if (/^(auto|scroll|hidden|overlay)$/.test(overflowY) ||
          /^(auto|scroll|hidden|overlay)$/.test(overflowX)) return false;
      ancestor = ancestor.parentElement ?? ancestor.getRootNode().host;
    }
    return true;
  }

  function handleOverlays(first, checkScrollArea = false) {
    for (const element of elements(document)) {
      if (!element.style || session.sticky.has(element) || session.hidden.has(element)) continue;
      const style = getComputedStyle(element);
      if (checkScrollArea && element !== document.body && element !== document.documentElement &&
          /^(auto|scroll|overlay)$/.test(style.overflowY) &&
          element.scrollHeight > element.clientHeight + 1 &&
          element.clientWidth >= session.initial.viewWidth * 0.7 &&
          element.clientHeight >= session.initial.viewHeight * 0.7 &&
          style.visibility === "visible" && element.getClientRects().length) {
        throw new Error("เนื้อหาหลักอยู่ในกรอบเลื่อนแยก จึงแคปทั้งกรอบไม่ได้");
      }
      if (style.position === "sticky" && scrollsWithDocument(element)) {
        session.sticky.add(element);
        override(element, "position", "relative", session.overlays);
        for (const edge of ["top", "right", "bottom", "left"]) {
          override(element, edge, "auto", session.overlays);
        }
      } else if (!first && style.position === "fixed" && style.visibility !== "hidden") {
        session.hidden.add(element);
        override(element, "visibility", "hidden", session.overlays);
      } else if (!first && style.visibility === "visible") {
        // A descendant can explicitly override the visibility of a fixed ancestor.
        let parent = element.parentElement ?? element.getRootNode().host;
        while (parent && !session.hidden.has(parent)) {
          if (getComputedStyle(parent).visibility === "visible") break;
          parent = parent.parentElement ?? parent.getRootNode().host;
        }
        if (parent && session.hidden.has(parent)) {
          session.hidden.add(element);
          override(element, "visibility", "hidden", session.overlays);
        }
      }
    }
  }

  function stop() {
    if (!session) return;
    const current = session;
    session = undefined;
    clearTimeout(current.timer);
    current.input.abort();
    revert(current.overlays);
    window.scrollTo({left: current.initial.x, top: current.initial.y, behavior: "instant"});
    revert(current.scrollStyles);
    if (Math.abs(window.scrollX - current.initial.x) > 1 || Math.abs(window.scrollY - current.initial.y) > 1) {
      throw new Error("หน้าเว็บคืนตำแหน่งเลื่อนเดิมไม่ได้");
    }
  }

  function refreshTimeout() {
    clearTimeout(session.timer);
    session.timer = setTimeout(() => { try { stop(); } catch {} }, 12_000);
  }

  function start() {
    if (session) stop();
    if (!document.scrollingElement) throw new Error("หน้าเว็บยังไม่พร้อม ลองใหม่เมื่อโหลดเสร็จ");
    const initial = measure();
    if (initial.scale !== 1) throw new Error("กรุณาคืนการซูมแบบหนีบหน้าจอก่อนแคป");
    if (document.scrollingElement.scrollWidth > document.scrollingElement.clientWidth &&
        getComputedStyle(document.scrollingElement).direction === "rtl") {
      throw new Error("ยังแคปหน้าแนวกว้างที่เลื่อนจากขวาไปซ้ายไม่ได้");
    }
    session = {
      initial, overlays: [], scrollStyles: [], sticky: new WeakSet(),
      hidden: new WeakSet(), input: new AbortController(), interrupted: false
    };
    refreshTimeout();
    const {signal} = session.input;
    const interrupt = () => { if (session) session.interrupted = true; };
    for (const event of ["wheel", "touchmove", "pointerdown"]) {
      window.addEventListener(event, interrupt, {capture: true, passive: true, signal});
    }
    window.addEventListener("keydown", event => {
      if (scrollKeys.has(event.key)) interrupt();
    }, {capture: true, signal});
    for (const root of new Set([document.documentElement, document.scrollingElement])) {
      override(root, "scroll-behavior", "auto", session.scrollStyles);
      override(root, "scroll-snap-type", "none", session.scrollStyles);
      override(root, "overflow-anchor", "none", session.scrollStyles);
    }
    handleOverlays(true, true);
    return measure();
  }

  function repaint() {
    return new Promise((resolve, reject) => {
      let second;
      const first = requestAnimationFrame(() => {
        second = requestAnimationFrame(() => {
          clearTimeout(deadline);
          resolve();
        });
      });
      const deadline = setTimeout(() => {
        cancelAnimationFrame(first);
        cancelAnimationFrame(second);
        reject(new Error("หน้าเว็บหยุดแสดงภาพระหว่างแคป ลองเปิดแท็บเดิมแล้วแคปใหม่"));
      }, 1500);
    });
  }

  async function move(x, y, first) {
    window.scrollTo({left: x, top: y, behavior: "instant"});
    await repaint();
    handleOverlays(first);
    await new Promise(resolve => setTimeout(resolve, 120));
    const {viewWidth, viewHeight} = measure();
    const loading = [...document.images].filter(image => {
      if (image.complete) return false;
      const box = image.getBoundingClientRect();
      return box.width && box.height && box.bottom > 0 && box.right > 0 &&
        box.top < viewHeight && box.left < viewWidth;
    });
    if (loading.length) {
      const deadline = Date.now() + 2200;
      while (loading.some(image => !image.complete)) {
        if (Date.now() >= deadline) throw new Error("มีรูปบนหน้าเว็บที่ยังโหลดไม่เสร็จ ลองแคปใหม่เมื่อโหลดครบ");
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }
    handleOverlays(first);
    await repaint();
    if (!session || session.interrupted) throw new Error("มีการใช้งานหน้าเว็บระหว่างแคป กรุณารอให้แคปเสร็จ");
    return measure();
  }

  globalThis.gogiSnapPage = async (command, ...args) => {
    try {
      if (command === "start") return start();
      if (command === "finish") {
        stop();
        return {ok: true};
      }
      if (!session || session.interrupted) throw new Error("การแคปถูกขัดจังหวะ กรุณารอให้แคปเสร็จก่อนใช้งานหน้าเว็บ");
      refreshTimeout();
      return command === "move" ? await move(...args) : measure();
    } catch (error) {
      return {error: error.message};
    }
  };
})();
