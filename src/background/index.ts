import {
  blobToDataUrl,
  dataUrlToBlob,
  cropDataUrl,
  formatFileName,
  createFullPageCanvas,
} from '../shared/imageUtils';
import { loadRecordConfig, saveCapture, saveRecordConfig } from '../shared/storage';
import { CaptureItem, RECORDING_STATE_KEY, RecordingState, RuntimeMessage } from '../shared/types';

const idleState: RecordingState = {
  isRecording: false,
  isPaused: false,
  startedAt: null,
  elapsedMs: 0,
  recorderTabId: null,
};

let recordingState = idleState;
const stateReady = chrome.storage.session.get(RECORDING_STATE_KEY).then(async (stored) => {
  const saved = stored[RECORDING_STATE_KEY] as RecordingState | undefined;
  if (saved?.recorderTabId == null) return;
  const tab = await chrome.tabs.get(saved.recorderTabId).catch(() => undefined);
  if (tab?.url?.split('?')[0] === chrome.runtime.getURL('recorder.html')) {
    recordingState = saved;
    updateBadgeForRecording();
  } else {
    await saveRecordingState(idleState);
  }
});

async function saveRecordingState(state: RecordingState): Promise<void> {
  recordingState = state;
  updateBadgeForRecording();
  await chrome.storage.session.set({ [RECORDING_STATE_KEY]: state });
}

function isRestrictedUrl(url?: string): boolean {
  if (!url) return true;
  return (
    url.startsWith('chrome://') ||
    url.startsWith('chrome-extension://') ||
    url.startsWith('edge://') ||
    url.startsWith('about:') ||
    url.startsWith('https://chromewebstore.google.com') ||
    url.startsWith('https://chrome.google.com/webstore')
  );
}

async function getActiveTab(): Promise<chrome.tabs.Tab> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || tab.id === undefined) {
    throw new Error('未找到当前活动标签页');
  }
  return tab;
}

async function ensureContentScript(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['content.js'],
  });
}

async function openEditorTab(captureId?: string): Promise<void> {
  const path = captureId ? `editor.html?id=${encodeURIComponent(captureId)}` : 'editor.html';
  await chrome.tabs.create({ url: chrome.runtime.getURL(path) });
}

async function captureVisibleTabAndOpen(): Promise<void> {
  const tab = await getActiveTab();
  if (tab.windowId === undefined) throw new Error('无法获取当前窗口');
  const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  const blob = await dataUrlToBlob(dataUrl);
  const bitmap = await createImageBitmap(blob);
  const { width, height } = bitmap;
  bitmap.close();
  const item: CaptureItem = {
    id: crypto.randomUUID(),
    blob,
    width,
    height,
    mode: 'visible',
    title: tab.title || '可视区域截图',
    url: tab.url || '',
    createdAt: Date.now(),
  };
  await saveCapture(item);
  await openEditorTab(item.id);
}

async function startRegionSelect(): Promise<void> {
  const tab = await getActiveTab();
  if (isRestrictedUrl(tab.url)) {
    throw new Error('当前浏览器内置页面不支持区域框选，请切换到普通网页或使用「可视区域截图」');
  }
  await ensureContentScript(tab.id!);
  await chrome.tabs.sendMessage(tab.id!, { type: 'CONTENT_START_REGION' } satisfies RuntimeMessage);
}

async function startFullPageCapture(): Promise<void> {
  const tab = await getActiveTab();
  if (isRestrictedUrl(tab.url)) {
    throw new Error('当前浏览器内置页面不支持滚动长图，请切换到普通网页');
  }
  await ensureContentScript(tab.id!);
  await chrome.tabs.sendMessage(tab.id!, { type: 'CONTENT_START_FULLPAGE' } satisfies RuntimeMessage);
}

interface FullPageSession {
  id: string;
  canvas: ReturnType<typeof createFullPageCanvas>;
  nextIndex: number;
  timeout?: ReturnType<typeof setTimeout>;
}

const fullPages = new Map<number, FullPageSession>();

function discardFullPage(tabId: number, sessionId?: string) {
  const session = fullPages.get(tabId);
  if (!session || (sessionId && session.id !== sessionId)) return;
  clearTimeout(session.timeout);
  session.canvas.dispose();
  fullPages.delete(tabId);
  updateBadgeForRecording();
}

async function captureFrame(
  tab: chrome.tabs.Tab,
  message: Extract<RuntimeMessage, { type: 'CAPTURE_VIEWPORT_FRAME' }>
) {
  const tabId = tab.id!;
  const { sessionId, index, totalWidth, totalHeight, viewportHeight, scrollY, dpr } = message;
  if (index === 0) {
    discardFullPage(tabId);
    fullPages.set(tabId, {
      id: sessionId,
      canvas: createFullPageCanvas(totalWidth, totalHeight, dpr),
      nextIndex: 0,
    });
  }
  const session = fullPages.get(tabId);
  if (!session || session.id !== sessionId || session.nextIndex !== index) {
    throw new Error('长图任务已中断，请重新截图');
  }
  clearTimeout(session.timeout);
  session.timeout = setTimeout(() => discardFullPage(tabId, sessionId), 25000);
  try {
    if (!tab.active) throw new Error('截图期间请保持当前标签页可见');
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    if (!(await chrome.tabs.get(tabId)).active || fullPages.get(tabId) !== session) {
      throw new Error('截图期间标签页发生切换，请重试');
    }
    await session.canvas.append(dataUrl, scrollY, viewportHeight);
    if (fullPages.get(tabId) !== session) throw new Error('长图任务已取消');
    session.nextIndex++;
    const progress = Math.min(99, Math.round(((scrollY + viewportHeight) / totalHeight) * 100));
    if (!recordingState.isRecording) {
      await chrome.action.setBadgeText({ text: `${progress}%` });
      await chrome.action.setBadgeBackgroundColor({ color: '#4F46E5' });
    }
  } catch (error) {
    discardFullPage(tabId, sessionId);
    throw error;
  }
}

async function openRecorderTab(autoStart?: boolean): Promise<void> {
  if (recordingState.recorderTabId !== null) {
    try {
      const existing = await chrome.tabs.get(recordingState.recorderTabId);
      if (existing.id !== undefined && existing.url?.split('?')[0] === chrome.runtime.getURL('recorder.html')) {
        await chrome.tabs.update(existing.id, { active: true });
        if (existing.windowId !== undefined) {
          await chrome.windows.update(existing.windowId, { focused: true });
        }
        return;
      }
    } catch {
      await saveRecordingState(idleState);
    }
  }
  const url = chrome.runtime.getURL(autoStart ? 'recorder.html?autostart=1' : 'recorder.html');
  const tab = await chrome.tabs.create({ url });
  if (tab.id !== undefined) {
    await saveRecordingState({ ...idleState, recorderTabId: tab.id });
  }
}

function updateBadgeForRecording(): void {
  if (!recordingState.isRecording) {
    chrome.action.setBadgeText({ text: '' });
    return;
  }
  if (recordingState.isPaused) {
    chrome.action.setBadgeText({ text: 'II' });
    chrome.action.setBadgeBackgroundColor({ color: '#F59E0B' });
  } else {
    chrome.action.setBadgeText({ text: 'REC' });
    chrome.action.setBadgeBackgroundColor({ color: '#EF4444' });
  }
}

async function clearRecorderTab(tabId: number, keepTab = false) {
  await stateReady;
  if (tabId === recordingState.recorderTabId) {
    await saveRecordingState({ ...idleState, recorderTabId: keepTab ? tabId : null });
  }
}

chrome.tabs.onRemoved.addListener((tabId) => {
  discardFullPage(tabId);
  void clearRecorderTab(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.status === 'loading') {
    discardFullPage(tabId);
    void clearRecorderTab(tabId, tab.url?.split('?')[0] === chrome.runtime.getURL('recorder.html'));
  }
});

chrome.commands.onCommand.addListener((command) => {
  if (command === 'capture-visible') {
    void captureVisibleTabAndOpen().catch(console.error);
  } else if (command === 'capture-region') {
    void startRegionSelect().catch(console.error);
  } else if (command === 'capture-fullpage') {
    void startFullPageCapture().catch(console.error);
  }
});

chrome.runtime.onMessage.addListener((message: RuntimeMessage, sender, sendResponse) => {
  const handle = async (): Promise<unknown> => {
    await stateReady;
    switch (message.type) {
      case 'CAPTURE_VISIBLE': {
        await captureVisibleTabAndOpen();
        return { ok: true };
      }

      case 'START_REGION_SELECT': {
        await startRegionSelect();
        return { ok: true };
      }

      case 'START_FULLPAGE_CAPTURE': {
        await startFullPageCapture();
        return { ok: true };
      }

      case 'OPEN_EDITOR': {
        await openEditorTab(message.captureId);
        return { ok: true };
      }

      case 'OPEN_RECORDER': {
        if (message.config) {
          const prev = await loadRecordConfig();
          await saveRecordConfig({ ...prev, ...message.config });
        }
        await openRecorderTab(message.autoStart);
        return { ok: true };
      }

      case 'REGION_SELECTED': {
        const winId = sender.tab?.windowId;
        const rawUrl = await chrome.tabs.captureVisibleTab(winId ?? chrome.windows.WINDOW_ID_CURRENT, {
          format: 'png',
        });
        const cropped = await cropDataUrl(rawUrl, message.rect, message.dpr);

        if (message.action === 'copy') {
          return { ok: true, dataUrl: await blobToDataUrl(cropped.blob) };
        }

        if (message.action === 'download') {
          await chrome.downloads.download({
            url: await blobToDataUrl(cropped.blob),
            filename: formatFileName('snapcast-region', 'png'),
            saveAs: false,
          });
          return { ok: true };
        }

        const item: CaptureItem = {
          id: crypto.randomUUID(),
          ...cropped,
          mode: 'region',
          title: message.title || '区域截图',
          url: message.url || '',
          createdAt: Date.now(),
        };
        await saveCapture(item);
        await openEditorTab(item.id);
        return { ok: true, id: item.id };
      }

      case 'CAPTURE_VIEWPORT_FRAME': {
        if (sender.tab?.id == null) throw new Error('找不到截图页');
        await captureFrame(sender.tab, message);
        return { ok: true };
      }

      case 'CANCEL_FULLPAGE': {
        if (sender.tab?.id != null) discardFullPage(sender.tab.id, message.sessionId);
        return { ok: true };
      }

      case 'FULLPAGE_STITCH_AND_OPEN': {
        const tabId = sender.tab?.id;
        if (tabId == null) throw new Error('找不到截图页');
        const session = fullPages.get(tabId);
        if (!session || session.id !== message.sessionId) throw new Error('长图任务已中断，请重新截图');
        clearTimeout(session.timeout);
        try {
          if (!recordingState.isRecording) await chrome.action.setBadgeText({ text: '...' });
          const stitched = await session.canvas.finish();
          if (fullPages.get(tabId) !== session) throw new Error('长图任务已取消');
          const item: CaptureItem = {
            id: crypto.randomUUID(),
            ...stitched,
            mode: 'fullpage',
            title: message.title || '整页长图',
            url: message.url || '',
            createdAt: Date.now(),
          };
          await saveCapture(item);
          await openEditorTab(item.id);
          return { ok: true, id: item.id };
        } finally {
          discardFullPage(tabId, message.sessionId);
        }
      }

      case 'GET_RECORDING_STATE': {
        return { ok: true, state: recordingState };
      }

      case 'UPDATE_RECORDING_STATE': {
        if (sender.tab?.id == null || sender.url?.split('?')[0] !== chrome.runtime.getURL('recorder.html')) {
          throw new Error('无效的录屏页面');
        }
        await saveRecordingState({
          ...recordingState,
          ...message.state,
          recorderTabId: sender.tab.id,
        });
        return { ok: true, state: recordingState };
      }

      case 'CONTROL_RECORDING': {
        if (!recordingState.isRecording || recordingState.recorderTabId === null) {
          throw new Error('当前没有正在进行的录制');
        }
        return chrome.tabs.sendMessage(recordingState.recorderTabId, {
          type: 'APPLY_RECORDER_ACTION',
          action: message.action,
        } satisfies RuntimeMessage);
      }

      default:
        return { ok: false, error: 'Unknown message' };
    }
  };

  handle()
    .then((res) => sendResponse(res))
    .catch((err) => {
      console.error('[SnapCast background error]', err);
      sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
    });

  return true;
});
