import { Rect, RuntimeMessage } from '../shared/types';

declare global {
  interface Window {
    __SNAPCAST_CONTENT_LOADED__?: boolean;
  }
}

if (!window.__SNAPCAST_CONTENT_LOADED__) {
  window.__SNAPCAST_CONTENT_LOADED__ = true;

  let activeCleanup: (() => void) | null = null;
  let capturingPage = false;

  function showToast(text: string, duration = 2200, isError = false): void {
    const existing = document.getElementById('snapcast-toast-host');
    if (existing) existing.remove();

    const host = document.createElement('div');
    host.id = 'snapcast-toast-host';
    host.style.cssText =
      'position:fixed;top:20px;left:50%;transform:translateX(-50%);z-index:2147483647;pointer-events:none;';
    const shadow = host.attachShadow({ mode: 'open' });
    const pill = document.createElement('div');
    pill.textContent = text;
    pill.style.cssText = `
      background: ${isError ? '#991b1b' : '#0f172a'};
      color: #f8fafc;
      border: 1px solid ${isError ? '#ef4444' : '#334155'};
      padding: 10px 18px;
      border-radius: 999px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
      font-size: 13px;
      font-weight: 500;
      box-shadow: 0 10px 25px rgba(0,0,0,0.35);
      white-space: nowrap;
    `;
    shadow.appendChild(pill);
    document.documentElement.appendChild(host);
    setTimeout(() => host.remove(), duration);
  }

  function waitNextFrames(count = 2): Promise<void> {
    return new Promise((resolve) => {
      let n = count;
      const step = () => {
        if (--n <= 0) resolve();
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }

  function sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  }

  function startRegionSelector(): void {
    if (activeCleanup) {
      activeCleanup();
      activeCleanup = null;
    }

    const host = document.createElement('div');
    host.id = 'snapcast-region-host';
    host.style.cssText =
      'position:fixed;inset:0;width:100vw;height:100vh;z-index:2147483647;user-select:none;';
    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif; }
      .backdrop {
        position: fixed;
        inset: 0;
        cursor: crosshair;
        background: rgba(15, 23, 42, 0.36);
      }
      .backdrop.has-rect {
        background: transparent;
      }
      .hint {
        position: fixed;
        top: 18px;
        left: 50%;
        transform: translateX(-50%);
        background: rgba(15, 23, 42, 0.92);
        color: #f8fafc;
        border: 1px solid rgba(148, 163, 184, 0.3);
        padding: 8px 16px;
        border-radius: 999px;
        font-size: 13px;
        pointer-events: none;
        box-shadow: 0 8px 24px rgba(0,0,0,0.35);
      }
      .selection {
        position: fixed;
        border: 2px solid #38bdf8;
        box-shadow: 0 0 0 99999px rgba(15, 23, 42, 0.48);
        cursor: move;
        display: none;
      }
      .size-badge {
        position: absolute;
        top: -28px;
        left: 0;
        background: #0f172a;
        color: #e2e8f0;
        border: 1px solid rgba(56, 189, 248, 0.5);
        font-size: 12px;
        padding: 2px 8px;
        border-radius: 6px;
        white-space: nowrap;
        pointer-events: none;
      }
      .handle {
        position: absolute;
        width: 10px;
        height: 10px;
        background: #ffffff;
        border: 2px solid #0284c7;
        border-radius: 2px;
      }
      .handle[data-dir="nw"] { top: -5px; left: -5px; cursor: nwse-resize; }
      .handle[data-dir="n"]  { top: -5px; left: calc(50% - 5px); cursor: ns-resize; }
      .handle[data-dir="ne"] { top: -5px; right: -5px; cursor: nesw-resize; }
      .handle[data-dir="e"]  { top: calc(50% - 5px); right: -5px; cursor: ew-resize; }
      .handle[data-dir="se"] { bottom: -5px; right: -5px; cursor: nwse-resize; }
      .handle[data-dir="s"]  { bottom: -5px; left: calc(50% - 5px); cursor: ns-resize; }
      .handle[data-dir="sw"] { bottom: -5px; left: -5px; cursor: nesw-resize; }
      .handle[data-dir="w"]  { top: calc(50% - 5px); left: -5px; cursor: ew-resize; }
      .toolbar {
        position: fixed;
        display: none;
        align-items: center;
        gap: 6px;
        background: #0f172a;
        border: 1px solid #334155;
        padding: 6px 8px;
        border-radius: 10px;
        box-shadow: 0 12px 30px rgba(0,0,0,0.45);
      }
      .btn {
        border: none;
        border-radius: 7px;
        padding: 6px 12px;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
        color: #e2e8f0;
        background: #1e293b;
        transition: background 0.15s;
      }
      .btn:hover { background: #334155; }
      .btn.primary {
        background: #4f46e5;
        color: #fff;
      }
      .btn.primary:hover { background: #4338ca; }
      .btn.cancel { color: #fda4af; }
    `;

    const backdrop = document.createElement('div');
    backdrop.className = 'backdrop';

    const hint = document.createElement('div');
    hint.className = 'hint';
    hint.textContent = '拖拽框选截图区域 · 按 Esc 取消';

    const selection = document.createElement('div');
    selection.className = 'selection';

    const sizeBadge = document.createElement('div');
    sizeBadge.className = 'size-badge';
    selection.appendChild(sizeBadge);

    const dirs = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
    for (const dir of dirs) {
      const h = document.createElement('div');
      h.className = 'handle';
      h.dataset.dir = dir;
      selection.appendChild(h);
    }

    const toolbar = document.createElement('div');
    toolbar.className = 'toolbar';
    toolbar.innerHTML = `
      <button class="btn primary" data-action="edit">编辑标注</button>
      <button class="btn" data-action="copy">复制</button>
      <button class="btn" data-action="download">下载</button>
      <button class="btn cancel" data-action="cancel">取消</button>
    `;

    shadow.append(style, backdrop, hint, selection, toolbar);
    document.documentElement.appendChild(host);

    let rect: Rect | null = null;
    let mode: 'idle' | 'draw' | 'move' | 'resize' = 'idle';
    let resizeDir = '';
    let startX = 0;
    let startY = 0;
    let origRect: Rect = { x: 0, y: 0, width: 0, height: 0 };

    function clampRect(r: Rect): Rect {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const x = Math.max(0, Math.min(vw - 2, r.x));
      const y = Math.max(0, Math.min(vh - 2, r.y));
      const width = Math.max(2, Math.min(vw - x, r.width));
      const height = Math.max(2, Math.min(vh - y, r.height));
      return { x, y, width, height };
    }

    function render(): void {
      if (!rect || rect.width < 2 || rect.height < 2) {
        selection.style.display = 'none';
        toolbar.style.display = 'none';
        backdrop.classList.remove('has-rect');
        return;
      }

      backdrop.classList.add('has-rect');
      hint.style.display = 'none';
      selection.style.display = 'block';
      selection.style.left = `${rect.x}px`;
      selection.style.top = `${rect.y}px`;
      selection.style.width = `${rect.width}px`;
      selection.style.height = `${rect.height}px`;
      sizeBadge.textContent = `${Math.round(rect.width)} × ${Math.round(rect.height)} px`;
      sizeBadge.style.top = rect.y < 34 ? '6px' : '-28px';

      if (mode === 'idle') {
        toolbar.style.display = 'flex';
        const tbWidth = 250;
        const tbHeight = 42;
        let tx = rect.x + rect.width - tbWidth;
        if (tx < 8) tx = Math.max(8, rect.x);
        if (tx + tbWidth > window.innerWidth - 8) tx = window.innerWidth - tbWidth - 8;

        let ty = rect.y + rect.height + 10;
        if (ty + tbHeight > window.innerHeight - 8) {
          ty = Math.max(8, rect.y - tbHeight - 10);
        }
        toolbar.style.left = `${tx}px`;
        toolbar.style.top = `${ty}px`;
      } else {
        toolbar.style.display = 'none';
      }
    }

    const cleanup = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('keydown', onKeyDown, true);
      host.remove();
      if (activeCleanup === cleanup) activeCleanup = null;
    };
    activeCleanup = cleanup;

    async function confirmAction(action: 'edit' | 'copy' | 'download'): Promise<void> {
      if (!rect || rect.width < 4 || rect.height < 4) return;
      const finalRect = { ...rect };
      // Hide overlay completely before asking background to capture
      host.style.display = 'none';
      await waitNextFrames(2);

      try {
        const res = (await chrome.runtime.sendMessage({
          type: 'REGION_SELECTED',
          rect: finalRect,
          dpr: window.devicePixelRatio || 1,
          action,
          title: document.title,
          url: location.href,
        } satisfies RuntimeMessage)) as { ok: boolean; dataUrl?: string; error?: string };

        cleanup();

        if (!res?.ok) {
          showToast(res?.error || '截图失败，请重试', 2600, true);
          return;
        }

        if (action === 'copy' && res.dataUrl) {
          const blob = await (await fetch(res.dataUrl)).blob();
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          showToast('区域截图已复制到剪贴板');
        } else if (action === 'download') {
          showToast('区域截图已开始下载');
        }
      } catch (err) {
        cleanup();
        showToast(err instanceof Error ? err.message : '操作失败', 2600, true);
      }
    }

    backdrop.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      mode = 'draw';
      startX = e.clientX;
      startY = e.clientY;
      rect = { x: startX, y: startY, width: 0, height: 0 };
      render();
    });

    selection.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || !rect) return;
      e.stopPropagation();
      const target = e.target as HTMLElement;
      startX = e.clientX;
      startY = e.clientY;
      origRect = { ...rect };

      if (target.dataset.dir) {
        mode = 'resize';
        resizeDir = target.dataset.dir;
      } else {
        mode = 'move';
      }
      render();
    });

    toolbar.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === 'cancel') cleanup();
      else if (action === 'edit' || action === 'copy' || action === 'download') {
        void confirmAction(action);
      }
    });

    const onMouseMove = (e: MouseEvent) => {
      if (mode === 'idle') return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;

      if (mode === 'draw') {
        const x = Math.min(startX, e.clientX);
        const y = Math.min(startY, e.clientY);
        const width = Math.abs(dx);
        const height = Math.abs(dy);
        rect = clampRect({ x, y, width, height });
      } else if (mode === 'move') {
        const nx = Math.max(0, Math.min(window.innerWidth - origRect.width, origRect.x + dx));
        const ny = Math.max(0, Math.min(window.innerHeight - origRect.height, origRect.y + dy));
        rect = { ...origRect, x: nx, y: ny };
      } else if (mode === 'resize') {
        let { x, y, width, height } = origRect;
        if (resizeDir.includes('e')) width = Math.max(12, origRect.width + dx);
        if (resizeDir.includes('s')) height = Math.max(12, origRect.height + dy);
        if (resizeDir.includes('w')) {
          const nw = Math.max(12, origRect.width - dx);
          x = origRect.x + (origRect.width - nw);
          width = nw;
        }
        if (resizeDir.includes('n')) {
          const nh = Math.max(12, origRect.height - dy);
          y = origRect.y + (origRect.height - nh);
          height = nh;
        }
        rect = clampRect({ x, y, width, height });
      }
      render();
    };

    const onMouseUp = () => {
      if (mode === 'idle') return;
      mode = 'idle';
      if (rect && (rect.width < 8 || rect.height < 8)) {
        rect = null;
      }
      render();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cleanup();
      } else if (e.key === 'Enter' && rect && rect.width >= 8 && rect.height >= 8) {
        e.preventDefault();
        void confirmAction('edit');
      }
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('keydown', onKeyDown, true);
  }

  async function startFullPageCapture(): Promise<void> {
    if (capturingPage) return;
    capturingPage = true;
    if (activeCleanup) {
      activeCleanup();
      activeCleanup = null;
    }

    const sessionId = crypto.getRandomValues(new Uint32Array(4)).join('-');
    let cancelled = false;
    const cancel = () => {
      if (cancelled) return;
      cancelled = true;
      void chrome.runtime.sendMessage({ type: 'CANCEL_FULLPAGE', sessionId } satisfies RuntimeMessage).catch(() => {});
    };
    const onVisibilityChange = () => {
      if (document.hidden) cancel();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancel();
    };
    window.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('visibilitychange', onVisibilityChange);

    const origScrollX = window.scrollX;
    const origScrollY = window.scrollY;
    const html = document.documentElement;
    const restoreStyles: Array<() => void> = [];
    const override = (element: HTMLElement, name: string, value: string) => {
      const previous = element.style.getPropertyValue(name);
      const priority = element.style.getPropertyPriority(name);
      restoreStyles.push(() => element.style.setProperty(name, previous, priority));
      element.style.setProperty(name, value, 'important');
    };
    const fixed: HTMLElement[] = [];
    const sticky: HTMLElement[] = [];
    try {
      const scrollbarStyle = new CSSStyleSheet();
      scrollbarStyle.replaceSync(`
        :root, :root * {
          scrollbar-width: none !important;
          scrollbar-gutter: auto !important;
        }
        :root::-webkit-scrollbar, :root *::-webkit-scrollbar {
          display: none !important;
          width: 0 !important;
          height: 0 !important;
        }
      `);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, scrollbarStyle];
      restoreStyles.push(() => {
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== scrollbarStyle);
      });
      override(html, 'scrollbar-width', 'none');
      override(html, 'scrollbar-gutter', 'auto');
      override(html, 'scroll-behavior', 'auto');
      override(html, 'scroll-snap-type', 'none');
      const all = document.body.querySelectorAll<HTMLElement>('*');
      for (const el of all) {
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        if (style.position === 'fixed') fixed.push(el);
        if (style.position === 'sticky') sticky.push(el);
      }
      for (const element of sticky) {
        override(element, 'top', 'auto');
        override(element, 'bottom', 'auto');
      }

      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;
      if (viewportHeight < 1 || viewportWidth < 1) throw new Error('请先恢复浏览器窗口');
      const totalHeight = Math.max(
        document.body.scrollHeight,
        document.documentElement.scrollHeight,
        viewportHeight
      );
      const dpr = window.devicePixelRatio || 1;
      const maxScrollY = Math.max(0, totalHeight - viewportHeight);

      const frameCount = Math.ceil(totalHeight / viewportHeight);
      let lastCaptureTime = 0;

      for (let index = 0; index < frameCount; index++) {
        if (cancelled) {
          showToast('已取消整页截图');
          return;
        }

        const targetY = Math.min(index * viewportHeight, maxScrollY);
        window.scrollTo(0, targetY);

        if (index === 1) {
          for (const element of fixed) override(element, 'visibility', 'hidden');
        }

        await waitNextFrames(2);
        // Respect Chrome's captureVisibleTab quota (~2 calls/sec -> min 560ms interval)
        const now = Date.now();
        const waitMs = Math.max(120, 560 - (now - lastCaptureTime));
        await sleep(waitMs);

        if (cancelled) {
          showToast('已取消整页截图');
          return;
        }

        if (viewportWidth !== window.innerWidth || viewportHeight !== window.innerHeight ||
            dpr !== window.devicePixelRatio || Math.abs(window.scrollY - targetY) > 1) {
          throw new Error('页面尺寸或滚动位置发生变化，请重新截图');
        }
        lastCaptureTime = Date.now();
        const res = (await chrome.runtime.sendMessage({
          type: 'CAPTURE_VIEWPORT_FRAME',
          sessionId,
          index,
          scrollY: targetY,
          viewportHeight,
          totalWidth: viewportWidth,
          totalHeight,
          dpr,
        } satisfies RuntimeMessage)) as { ok: boolean; error?: string };
        if (cancelled) return;
        if (!res?.ok) throw new Error(res?.error || '捕获画面失败');
        if (Math.abs(window.scrollY - targetY) > 1) throw new Error('截图期间请勿滚动页面');
      }

      document.removeEventListener('visibilitychange', onVisibilityChange);
      const stitchRes = (await chrome.runtime.sendMessage({
        type: 'FULLPAGE_STITCH_AND_OPEN',
        sessionId,
        title: document.title,
        url: location.href,
      } satisfies RuntimeMessage)) as { ok: boolean; error?: string };

      if (!stitchRes?.ok) {
        throw new Error(stitchRes?.error || '拼接长图失败');
      }
    } catch (err) {
      if (!cancelled) showToast(err instanceof Error ? err.message : '整页截图失败', 3000, true);
      cancel();
    } finally {
      capturingPage = false;
      for (const restore of restoreStyles.reverse()) restore();
      window.scrollTo({ left: origScrollX, top: origScrollY, behavior: 'instant' });
      window.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
  }

  chrome.runtime.onMessage.addListener((message: RuntimeMessage, _sender, sendResponse) => {
    if (message.type === 'CONTENT_START_REGION') {
      if (!capturingPage) startRegionSelector();
      sendResponse({ ok: true });
    } else if (message.type === 'CONTENT_START_FULLPAGE') {
      void startFullPageCapture();
      sendResponse({ ok: true });
    }
  });
}
