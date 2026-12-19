import React, { useEffect, useState } from 'react';
import {
  Camera,
  Crop,
  ScrollText,
  Video,
  Monitor,
  AppWindow,
  Globe,
  Mic,
  Volume2,
  UserCircle2,
  Pause,
  Play,
  Square,
  ExternalLink,
  History,
  AlertCircle,
} from 'lucide-react';
import {
  CaptureSummary,
  RECORDING_STATE_KEY,
  RecordingState,
  RecordSource,
  RuntimeMessage,
} from '../shared/types';
import { listCaptures } from '../shared/storage';
import { useRecordConfig } from '../shared/useRecordConfig';
import { formatDuration } from '../shared/imageUtils';
import { ThemeToggle } from '../shared/ThemeToggle';
import { ClearHistoryButton, subscribeToHistoryClear } from '../shared/ClearHistoryButton';

type TabKey = 'screenshot' | 'record';

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('screenshot');
  const { config: recordConfig, updateConfig, ready, saveError } = useRecordConfig();
  const [recordingState, setRecordingState] = useState<RecordingState | null>(null);
  const [now, setNow] = useState(Date.now);
  const [recentCaptures, setRecentCaptures] = useState<CaptureSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let loadingCaptures = true;
    const unsubscribe = subscribeToHistoryClear(() => {
      loadingCaptures = false;
      setRecentCaptures([]);
    });
    void listCaptures(3).then((items) => {
      if (loadingCaptures) setRecentCaptures(items);
    }).catch(() => setError('加载最近截图失败'));
    let pending = true;
    const onChange = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== 'session' || !changes[RECORDING_STATE_KEY]) return;
      pending = false;
      setRecordingState(changes[RECORDING_STATE_KEY].newValue ?? null);
      setNow(Date.now());
    };
    chrome.storage.onChanged.addListener(onChange);
    void chrome.runtime
      .sendMessage({ type: 'GET_RECORDING_STATE' } satisfies RuntimeMessage)
      .then((res: { ok?: boolean; state?: RecordingState }) => {
        if (pending && res?.ok && res.state) setRecordingState(res.state);
      })
      .catch(() => {});
    return () => {
      loadingCaptures = false;
      unsubscribe();
      pending = false;
      chrome.storage.onChanged.removeListener(onChange);
    };
  }, []);

  useEffect(() => {
    if (!recordingState?.isRecording || recordingState.isPaused) return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [recordingState]);

  const triggerAction = async (key: string, msg: RuntimeMessage, closeOnSuccess = true) => {
    setError(null);
    setBusy(key);
    try {
      const res = (await chrome.runtime.sendMessage(msg)) as { ok?: boolean; error?: string };
      if (!res?.ok) {
        setError(res?.error || '操作失败，请重试');
        setBusy(null);
        return;
      }
      if (closeOnSuccess) window.close();
      else setBusy(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败');
      setBusy(null);
    }
  };

  const sources: Array<{ id: RecordSource; label: string; icon: React.ReactNode }> = [
    { id: 'tab', label: '标签页', icon: <Globe className="w-4 h-4" /> },
    { id: 'window', label: '应用窗口', icon: <AppWindow className="w-4 h-4" /> },
    { id: 'screen', label: '整个屏幕', icon: <Monitor className="w-4 h-4" /> },
  ];

  return (
    <div className="w-[360px] bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 select-none">
      {/* Header */}
      <header className="flex items-center justify-between px-4 py-3 border-b border-slate-200/80 dark:border-slate-800/80 bg-white/90 dark:bg-slate-900/60">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-indigo-500 to-sky-500 flex items-center justify-center shadow-md shadow-indigo-500/20">
            <Camera className="w-4 h-4 text-white" />
          </div>
          <div>
            <h1 className="text-sm font-semibold tracking-tight leading-none text-slate-900 dark:text-slate-100">SnapCast</h1>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">截图 · 标注 · 高清录屏</p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <ThemeToggle />
          <button
            onClick={() => void triggerAction('editor', { type: 'OPEN_EDITOR' })}
            className="text-xs text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 flex items-center gap-1 px-2 py-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
            title="查看全部截图"
          >
            <History className="w-3.5 h-3.5" />
            <span>图库</span>
          </button>
        </div>
      </header>

      {/* Live recording banner */}
      {recordingState?.isRecording && (
        <div className="mx-3 mt-3 p-2.5 rounded-xl bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/40 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                recordingState.isPaused ? 'bg-amber-400' : 'bg-rose-500 animate-pulse'
              }`}
            />
            <div className="text-xs">
              <div className="font-medium text-rose-700 dark:text-rose-200">
                {recordingState.isPaused ? '录制已暂停' : '正在录制中'}
              </div>
              <div className="text-[11px] text-rose-600/80 dark:text-rose-300/80 font-mono">
                {formatDuration(recordingState.isPaused || !recordingState.startedAt
                  ? recordingState.elapsedMs
                  : now - recordingState.startedAt)}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              disabled={busy !== null}
              onClick={() => void triggerAction('pause', {
                type: 'CONTROL_RECORDING',
                action: recordingState.isPaused ? 'resume' : 'pause',
              }, false)}
              className="p-1.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-rose-200/80 dark:border-transparent text-slate-700 dark:text-slate-200 cursor-pointer"
              title={recordingState.isPaused ? '继续录制' : '暂停录制'}
            >
              {recordingState.isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            </button>
            <button
              disabled={busy !== null}
              onClick={() => void triggerAction('stop', { type: 'CONTROL_RECORDING', action: 'stop' }, false)}
              className="p-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
              title="停止录制"
            >
              <Square className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => void triggerAction('focus-rec', { type: 'OPEN_RECORDER' })}
              className="p-1.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-rose-200/80 dark:border-transparent text-slate-700 dark:text-slate-200 cursor-pointer"
              title="回到录屏页面"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Mode Tabs */}
      <div className="grid grid-cols-2 gap-1 p-1.5 mx-3 mt-3 bg-slate-200/70 dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800">
        <button
          onClick={() => {
            setActiveTab('screenshot');
            setError(null);
          }}
          className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-medium transition cursor-pointer ${
            activeTab === 'screenshot'
              ? 'bg-indigo-600 text-white shadow'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <Camera className="w-3.5 h-3.5" />
          网页截图
        </button>
        <button
          onClick={() => {
            setActiveTab('record');
            setError(null);
          }}
          className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-medium transition cursor-pointer ${
            activeTab === 'record'
              ? 'bg-rose-600 text-white shadow'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <Video className="w-3.5 h-3.5" />
          屏幕录制
        </button>
      </div>

      {/* Error banner */}
      {(error || saveError) && (
        <div className="mx-3 mt-3 p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/80 border border-rose-200 dark:border-rose-500/40 text-xs text-rose-700 dark:text-rose-200 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-500 dark:text-rose-400" />
          <span>{error || '无法保存录屏配置，请重试'}</span>
        </div>
      )}

      {/* Content */}
      <main className="p-3">
        {activeTab === 'screenshot' ? (
          <div className="space-y-2">
            <button
              disabled={busy !== null}
              onClick={() => void triggerAction('visible', { type: 'CAPTURE_VISIBLE' })}
              className="w-full flex items-center justify-between p-3 rounded-xl bg-white dark:bg-slate-900 hover:bg-slate-100/80 dark:hover:bg-slate-800/90 border border-slate-200 dark:border-slate-800 hover:border-indigo-400 dark:hover:border-indigo-500/50 shadow-xs dark:shadow-none transition text-left cursor-pointer disabled:opacity-50"
            >
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                  <Camera className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">可视区域截图</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">快速截取当前浏览器窗口画面</div>
                </div>
              </div>
              <kbd className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                Alt+Shift+V
              </kbd>
            </button>

            <button
              disabled={busy !== null}
              onClick={() => void triggerAction('region', { type: 'START_REGION_SELECT' })}
              className="w-full flex items-center justify-between p-3 rounded-xl bg-white dark:bg-slate-900 hover:bg-slate-100/80 dark:hover:bg-slate-800/90 border border-slate-200 dark:border-slate-800 hover:border-sky-400 dark:hover:border-sky-500/50 shadow-xs dark:shadow-none transition text-left cursor-pointer disabled:opacity-50"
            >
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-sky-50 dark:bg-sky-500/15 text-sky-600 dark:text-sky-400 flex items-center justify-center">
                  <Crop className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">区域框选截图</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">自由拖拽框选 · 支持一键复制或标注</div>
                </div>
              </div>
              <kbd className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                Alt+Shift+S
              </kbd>
            </button>

            <button
              disabled={busy !== null}
              onClick={() => void triggerAction('fullpage', { type: 'START_FULLPAGE_CAPTURE' })}
              className="w-full flex items-center justify-between p-3 rounded-xl bg-white dark:bg-slate-900 hover:bg-slate-100/80 dark:hover:bg-slate-800/90 border border-slate-200 dark:border-slate-800 hover:border-emerald-400 dark:hover:border-emerald-500/50 shadow-xs dark:shadow-none transition text-left cursor-pointer disabled:opacity-50"
            >
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                  <ScrollText className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">整页滚动长图</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">自动隐藏滚动条，逐屏拼接长图</div>
                </div>
              </div>
              <kbd className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                Alt+Shift+F
              </kbd>
            </button>

            {/* Recent Captures */}
            {recentCaptures.length > 0 && (
              <div className="pt-2">
                <div className="flex items-center gap-3 mb-1.5 px-0.5">
                  <span className="mr-auto text-[11px] font-medium text-slate-500 dark:text-slate-400">最近截图</span>
                  <ClearHistoryButton
                    onCleared={() => {
                      setRecentCaptures([]);
                      setError(null);
                    }}
                    onError={setError}
                  />
                  <button
                    onClick={() => void triggerAction('editor', { type: 'OPEN_EDITOR' })}
                    className="text-[11px] text-indigo-600 dark:text-indigo-400 hover:text-indigo-500 dark:hover:text-indigo-300 cursor-pointer"
                  >
                    查看全部
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {recentCaptures.map((item) => (
                    <button
                      key={item.id}
                      onClick={() =>
                        void triggerAction(`open-${item.id}`, {
                          type: 'OPEN_EDITOR',
                          captureId: item.id,
                        })
                      }
                      className="group relative aspect-video rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800 hover:border-indigo-500 bg-slate-100 dark:bg-slate-900 cursor-pointer"
                      title={item.title}
                    >
                      <img
                        src={item.thumbnail}
                        alt={item.title}
                        className="w-full h-full object-cover group-hover:scale-105 transition"
                      />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : !ready ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">正在加载录屏配置…</p>
        ) : recordingState?.isRecording ? (
          <button className="w-full p-3 text-sm rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-indigo-400 text-slate-800 dark:text-slate-100 transition cursor-pointer" onClick={() => void triggerAction('studio', { type: 'OPEN_RECORDER' })}>
            回到录屏工作室
          </button>
        ) : (
          <div className="space-y-3">
            {/* Source selection */}
            <div>
              <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block mb-1.5">录制范围</label>
              <div className="grid grid-cols-3 gap-1.5">
                {sources.map((src) => (
                  <button
                    key={src.id}
                    onClick={() => updateConfig({ source: src.id })}
                    className={`flex flex-col items-center gap-1 py-2.5 px-2 rounded-xl border text-xs transition cursor-pointer ${
                      recordConfig.source === src.id
                        ? 'bg-rose-50 dark:bg-rose-500/15 border-rose-500 text-rose-700 dark:text-rose-200 font-medium'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    {src.icon}
                    <span>{src.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Toggles */}
            <div className="space-y-1.5">
              <ToggleRow
                icon={<Volume2 className="w-4 h-4 text-sky-500 dark:text-sky-400" />}
                label="系统 / 标签页声音"
                checked={recordConfig.systemAudio}
                onChange={(v) => updateConfig({ systemAudio: v })}
              />
              <ToggleRow
                icon={<Mic className="w-4 h-4 text-emerald-500 dark:text-emerald-400" />}
                label="麦克风人声"
                checked={recordConfig.micAudio}
                onChange={(v) => updateConfig({ micAudio: v })}
              />
              <ToggleRow
                icon={<UserCircle2 className="w-4 h-4 text-violet-500 dark:text-violet-400" />}
                label="摄像头画中画"
                checked={recordConfig.webcamPip}
                onChange={(v) => updateConfig({ webcamPip: v })}
              />
            </div>

            {/* Format */}
            <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <span className="text-xs text-slate-700 dark:text-slate-300">录制格式</span>
              <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-950 p-0.5 rounded-lg border border-slate-200 dark:border-slate-800">
                {(['mp4', 'webm'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    onClick={() => updateConfig({ format: fmt })}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium uppercase transition cursor-pointer ${
                      recordConfig.format === fmt
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs dark:shadow-none'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {fmt}
                  </button>
                ))}
              </div>
            </div>

            {/* Start button */}
            <button
              onClick={() =>
                void triggerAction('record', {
                  type: 'OPEN_RECORDER',
                  config: recordConfig,
                  autoStart: true,
                })
              }
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-rose-600 to-pink-600 hover:from-rose-500 hover:to-pink-500 text-white text-sm font-semibold shadow-lg shadow-rose-500/25 dark:shadow-rose-900/30 transition flex items-center justify-center gap-2 cursor-pointer"
            >
              <span className="w-2.5 h-2.5 rounded-full bg-white" />
              开始录屏
            </button>

            <button
              onClick={() =>
                void triggerAction('studio', {
                  type: 'OPEN_RECORDER',
                  config: recordConfig,
                  autoStart: false,
                })
              }
              className="w-full py-1.5 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition cursor-pointer"
            >
              打开录屏工作室（调试摄像头/麦克风 · 导出 GIF）
            </button>
          </div>
        )}
      </main>
    </div>
  );
}

function ToggleRow({
  icon,
  label,
  checked,
  onChange,
}: {
  icon: React.ReactNode;
  label: string;
  checked: boolean;
  onChange: (val: boolean) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className="w-full flex items-center justify-between px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 transition cursor-pointer"
    >
      <div className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-200">
        {icon}
        <span>{label}</span>
      </div>
      <div
        className={`w-9 h-5 rounded-full p-0.5 transition-colors ${
          checked ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'
        }`}
      >
        <div
          className={`w-4 h-4 rounded-full bg-white shadow-xs transition-transform ${
            checked ? 'translate-x-4' : 'translate-x-0'
          }`}
        />
      </div>
    </button>
  );
}
