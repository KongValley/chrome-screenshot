import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  MousePointer2,
  Pencil,
  ArrowUpRight,
  Square,
  Circle,
  Type,
  Grid2x2,
  Crop,
  Undo2,
  Redo2,
  Trash2,
  Copy,
  Check,
  Download,
  ZoomIn,
  ZoomOut,
  Maximize2,
  PanelLeft,
  Upload,
  X,
} from 'lucide-react';
import { CaptureSummary, Rect } from '../shared/types';
import { deleteCapture, getCapture, listCaptures } from '../shared/storage';
import { formatFileName } from '../shared/imageUtils';
import { ThemeToggle } from '../shared/ThemeToggle';
import { ClearHistoryButton, subscribeToHistoryClear } from '../shared/ClearHistoryButton';
import {
  Annotation,
  COLOR_PALETTE,
  EditorSnapshot,
  Point,
  STROKE_SIZES,
  ToolType,
} from './types';
import {
  hitTestAnnotation,
  renderComposition,
  translateAnnotation,
} from './renderer';

const initialCaptureId = new URLSearchParams(window.location.search).get('id');

export default function App() {
  const [captures, setCaptures] = useState<CaptureSummary[]>([]);
  const [activeCaptureId, setActiveCaptureId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(!initialCaptureId);

  const [history, setHistory] = useState<EditorSnapshot[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const current = historyIdx >= 0 ? history[historyIdx] : null;

  const [tool, setTool] = useState<ToolType>('arrow');
  const [color, setColor] = useState<string>(COLOR_PALETTE[0]);
  const [sizeIdx, setSizeIdx] = useState<number>(1);
  const [zoom, setZoom] = useState<number>(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [draft, setDraft] = useState<Annotation | null>(null);
  const [cropRect, setCropRect] = useState<Rect | null>(null);
  const [textInput, setTextInput] = useState<{ x: number; y: number; value: string } | null>(null);

  const [copied, setCopied] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const baseImageRef = useRef<HTMLImageElement | null>(null);
  const imageUrlRef = useRef<string | null>(null);
  const loadSequence = useRef(0);
  const dragStateRef = useRef<{
    active: boolean;
    mode: 'draw' | 'move' | 'crop';
    start: Point;
    last: Point;
    originAnn?: Annotation;
  }>({ active: false, mode: 'draw', start: { x: 0, y: 0 }, last: { x: 0, y: 0 } });

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((t) => (t === msg ? null : t)), 2200);
  }, []);

  const fitToViewport = useCallback((w: number, h: number) => {
    const vp = viewportRef.current;
    if (!vp || w <= 0 || h <= 0) return;
    const padX = 80;
    const padY = 80;
    const scale = Math.min(1, (vp.clientWidth - padX) / w, (vp.clientHeight - padY) / h);
    setZoom(Math.max(0.01, Math.floor(scale * 100) / 100));
    vp.scrollTo(0, 0);
  }, []);

  const loadImageIntoEditor = useCallback(
    async (source: string | File) => {
      const sequence = ++loadSequence.current;
      const id = typeof source === 'string' ? source : null;
      const blob = typeof source === 'string' ? (await getCapture(source))?.blob : source;
      if (sequence !== loadSequence.current) return;
      if (!blob) {
        showToast('截图已删除或已过期');
        return;
      }
      const src = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        if (sequence !== loadSequence.current) {
          URL.revokeObjectURL(src);
          return;
        }
        if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
        imageUrlRef.current = src;
        baseImageRef.current = img;
        const snap: EditorSnapshot = {
          imageSrc: src,
          width: img.naturalWidth,
          height: img.naturalHeight,
          annotations: [],
        };
        setHistory([snap]);
        setHistoryIdx(0);
        setActiveCaptureId(id);
        setSelectedId(null);
        setCropRect(null);
        setTextInput(null);
        fitToViewport(img.naturalWidth, img.naturalHeight);
      };
      img.onerror = () => {
        URL.revokeObjectURL(src);
        if (sequence === loadSequence.current) showToast('无法打开图片');
      };
      img.src = src;
    },
    [fitToViewport, showToast]
  );

  // Gallery links omit the ID and preview the newest screenshot alongside the list.
  useEffect(() => {
    let cancelled = false;
    const unsubscribe = subscribeToHistoryClear(() => {
      cancelled = true;
      // Keep any work in progress in other editor tabs open as a standalone image.
      setActiveCaptureId(null);
      setCaptures([]);
    });
    void (async () => {
      const all = await listCaptures();
      if (cancelled) return;
      setCaptures(all);
      const target = all.find((item) => item.id === initialCaptureId) ?? all[0];
      if (target) {
        await loadImageIntoEditor(target.id);
      } else {
        setSidebarOpen(true);
      }
    })().catch(() => showToast('加载截图历史失败'));
    return () => {
      cancelled = true;
      unsubscribe();
      loadSequence.current++;
      if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
    };
  }, [loadImageIntoEditor, showToast]);

  // Sync base image whenever undo/redo changes imageSrc (e.g. after crop)
  useEffect(() => {
    if (!current) return;
    if (baseImageRef.current && baseImageRef.current.src === current.imageSrc) {
      const ctx = canvasRef.current?.getContext('2d');
      if (ctx) {
        renderComposition(ctx, baseImageRef.current, current.annotations, selectedId, draft);
      }
      return;
    }
    const img = new Image();
    img.onload = () => {
      baseImageRef.current = img;
      const ctx = canvasRef.current?.getContext('2d');
      if (ctx) {
        renderComposition(ctx, img, current.annotations, selectedId, draft);
      }
    };
    img.src = current.imageSrc;
    return () => { img.onload = null; };
  }, [current, selectedId, draft]);

  const pushSnapshot = useCallback(
    (next: EditorSnapshot) => {
      setHistory((prev) => {
        const sliced = prev.slice(0, historyIdx + 1);
        return [...sliced, next];
      });
      setHistoryIdx((idx) => idx + 1);
    },
    [historyIdx]
  );

  const canUndo = historyIdx > 0;
  const canRedo = historyIdx >= 0 && historyIdx < history.length - 1;

  const undo = useCallback(() => {
    if (!canUndo) return;
    setSelectedId(null);
    setCropRect(null);
    setHistoryIdx((i) => i - 1);
  }, [canUndo]);

  const redo = useCallback(() => {
    if (!canRedo) return;
    setSelectedId(null);
    setCropRect(null);
    setHistoryIdx((i) => i + 1);
  }, [canRedo]);

  const deleteSelected = useCallback(() => {
    if (!current || !selectedId) return;
    pushSnapshot({
      ...current,
      annotations: current.annotations.filter((a) => a.id !== selectedId),
    });
    setSelectedId(null);
  }, [current, selectedId, pushSnapshot]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (textInput) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
        e.preventDefault();
        deleteSelected();
        return;
      }
      if (e.key === 'Escape') {
        setSelectedId(null);
        setCropRect(null);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const map: Record<string, ToolType> = {
        v: 'select',
        p: 'pen',
        a: 'arrow',
        r: 'rect',
        o: 'ellipse',
        t: 'text',
        m: 'mosaic',
        c: 'crop',
      };
      const mapped = map[e.key.toLowerCase()];
      if (mapped) {
        setTool(mapped);
        if (mapped !== 'crop') setCropRect(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [textInput, undo, redo, selectedId, deleteSelected]);

  const getCanvasPoint = (e: React.MouseEvent): Point => {
    const canvas = canvasRef.current!;
    const bounds = canvas.getBoundingClientRect();
    const scaleX = canvas.width / bounds.width;
    const scaleY = canvas.height / bounds.height;
    return {
      x: (e.clientX - bounds.left) * scaleX,
      y: (e.clientY - bounds.top) * scaleY,
    };
  };

  const commitText = () => {
    if (!textInput || !current) return;
    const trimmed = textInput.value.trim();
    if (trimmed) {
      const size = STROKE_SIZES[sizeIdx];
      const ann: Annotation = {
        id: crypto.randomUUID(),
        type: 'text',
        x: textInput.x,
        y: textInput.y,
        text: trimmed,
        color,
        fontSize: size.fontSize,
      };
      pushSnapshot({
        ...current,
        annotations: [...current.annotations, ann],
      });
    }
    setTextInput(null);
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    if (!current || e.button !== 0) return;
    if (textInput) {
      commitText();
      return;
    }

    const pt = getCanvasPoint(e);
    const size = STROKE_SIZES[sizeIdx];

    if (tool === 'text') {
      setTextInput({ x: pt.x, y: pt.y, value: '' });
      return;
    }

    if (tool === 'crop') {
      dragStateRef.current = { active: true, mode: 'crop', start: pt, last: pt };
      setCropRect({ x: pt.x, y: pt.y, width: 0, height: 0 });
      return;
    }

    if (tool === 'select') {
      const ctx = canvasRef.current?.getContext('2d') ?? null;
      const hit = hitTestAnnotation(pt, current.annotations, ctx);
      setSelectedId(hit?.id ?? null);
      if (hit) {
        dragStateRef.current = {
          active: true,
          mode: 'move',
          start: pt,
          last: pt,
          originAnn: hit,
        };
      }
      return;
    }

    setSelectedId(null);
    dragStateRef.current = { active: true, mode: 'draw', start: pt, last: pt };

    const id = crypto.randomUUID();
    if (tool === 'pen') {
      setDraft({ id, type: 'pen', points: [pt], color, strokeWidth: size.value });
    } else if (tool === 'arrow') {
      setDraft({
        id,
        type: 'arrow',
        x1: pt.x,
        y1: pt.y,
        x2: pt.x,
        y2: pt.y,
        color,
        strokeWidth: size.value,
      });
    } else if (tool === 'rect') {
      setDraft({
        id,
        type: 'rect',
        x: pt.x,
        y: pt.y,
        width: 0,
        height: 0,
        color,
        strokeWidth: size.value,
      });
    } else if (tool === 'ellipse') {
      setDraft({
        id,
        type: 'ellipse',
        x: pt.x,
        y: pt.y,
        width: 0,
        height: 0,
        color,
        strokeWidth: size.value,
      });
    } else if (tool === 'mosaic') {
      setDraft({
        id,
        type: 'mosaic',
        x: pt.x,
        y: pt.y,
        width: 0,
        height: 0,
        blockSize: size.mosaic,
      });
    }
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    const drag = dragStateRef.current;
    if (!drag.active || !current) return;
    const pt = getCanvasPoint(e);

    if (drag.mode === 'crop') {
      const x = Math.max(0, Math.min(drag.start.x, pt.x));
      const y = Math.max(0, Math.min(drag.start.y, pt.y));
      const maxX = Math.min(current.width, Math.max(drag.start.x, pt.x));
      const maxY = Math.min(current.height, Math.max(drag.start.y, pt.y));
      setCropRect({ x, y, width: maxX - x, height: maxY - y });
      return;
    }

    if (drag.mode === 'move' && selectedId && drag.originAnn) {
      const dx = pt.x - drag.start.x;
      const dy = pt.y - drag.start.y;
      const moved = translateAnnotation(drag.originAnn, dx, dy);
      const ctx = canvasRef.current?.getContext('2d');
      if (ctx && baseImageRef.current) {
        const previewAnns = current.annotations.map((a) => (a.id === selectedId ? moved : a));
        renderComposition(ctx, baseImageRef.current, previewAnns, selectedId, null);
      }
      drag.last = pt;
      return;
    }

    if (drag.mode === 'draw' && draft) {
      if (draft.type === 'pen') {
        setDraft({ ...draft, points: [...draft.points, pt] });
      } else if (draft.type === 'arrow') {
        setDraft({ ...draft, x2: pt.x, y2: pt.y });
      } else if (draft.type === 'rect' || draft.type === 'ellipse' || draft.type === 'mosaic') {
        setDraft({
          ...draft,
          width: pt.x - drag.start.x,
          height: pt.y - drag.start.y,
        });
      }
    }
  };

  const handleMouseUp = () => {
    const drag = dragStateRef.current;
    if (!drag.active || !current) return;
    drag.active = false;

    if (drag.mode === 'move' && selectedId && drag.originAnn) {
      const dx = drag.last.x - drag.start.x;
      const dy = drag.last.y - drag.start.y;
      if (Math.hypot(dx, dy) > 1) {
        const moved = translateAnnotation(drag.originAnn, dx, dy);
        pushSnapshot({
          ...current,
          annotations: current.annotations.map((a) => (a.id === selectedId ? moved : a)),
        });
      }
      return;
    }

    if (drag.mode === 'draw' && draft) {
      const isTooSmall =
        (draft.type === 'pen' && draft.points.length < 2) ||
        (draft.type === 'arrow' && Math.hypot(draft.x2 - draft.x1, draft.y2 - draft.y1) < 6) ||
        ((draft.type === 'rect' || draft.type === 'ellipse' || draft.type === 'mosaic') &&
          Math.abs(draft.width) < 4 &&
          Math.abs(draft.height) < 4);

      if (!isTooSmall) {
        pushSnapshot({
          ...current,
          annotations: [...current.annotations, draft],
        });
      }
      setDraft(null);
    }
  };

  const renderFinalCanvas = (fillBackground?: string): HTMLCanvasElement | null => {
    if (!current || !baseImageRef.current) return null;
    const out = document.createElement('canvas');
    out.width = current.width;
    out.height = current.height;
    const ctx = out.getContext('2d');
    if (!ctx) return null;
    renderComposition(ctx, baseImageRef.current, current.annotations, null, null);
    if (fillBackground) {
      ctx.globalCompositeOperation = 'destination-over';
      ctx.fillStyle = fillBackground;
      ctx.fillRect(0, 0, out.width, out.height);
    }
    return out;
  };

  const applyCrop = () => {
    if (!current || !cropRect || cropRect.width < 8 || cropRect.height < 8) return;
    const full = renderFinalCanvas();
    if (!full) return;

    const sx = Math.round(cropRect.x);
    const sy = Math.round(cropRect.y);
    const sw = Math.round(cropRect.width);
    const sh = Math.round(cropRect.height);

    const cropped = document.createElement('canvas');
    cropped.width = sw;
    cropped.height = sh;
    const cctx = cropped.getContext('2d');
    if (!cctx) return;
    cctx.drawImage(full, sx, sy, sw, sh, 0, 0, sw, sh);

    const nextSrc = cropped.toDataURL('image/png');
    pushSnapshot({
      imageSrc: nextSrc,
      width: sw,
      height: sh,
      annotations: [],
    });
    setCropRect(null);
    setTool('select');
    fitToViewport(sw, sh);
    showToast(`已裁剪为 ${sw} × ${sh}`);
  };

  const copyToClipboard = async () => {
    const out = renderFinalCanvas();
    if (!out) return;
    try {
      const blob = await new Promise<Blob | null>((r) => out.toBlob(r, 'image/png'));
      if (!blob) throw new Error('生成图片失败');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setCopied(true);
      showToast('已复制到剪贴板');
      setTimeout(() => setCopied(false), 1800);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '复制失败，请检查剪贴板权限');
    }
  };

  const downloadImage = (format: 'png' | 'jpeg') => {
    const out = renderFinalCanvas(format === 'jpeg' ? '#ffffff' : undefined);
    if (!out) return;
    const mime = format === 'png' ? 'image/png' : 'image/jpeg';
    const dataUrl = out.toDataURL(mime, format === 'jpeg' ? 0.92 : undefined);
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = formatFileName('snapcast', format === 'jpeg' ? 'jpg' : 'png');
    a.click();
    showToast(`已导出 ${format.toUpperCase()} 图片`);
  };

  const handleUploadLocal = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    void loadImageIntoEditor(file);
    e.target.value = '';
  };

  const clearEditor = () => {
    if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
    imageUrlRef.current = null;
    baseImageRef.current = null;
    dragStateRef.current.active = false;
    setHistory([]);
    setHistoryIdx(-1);
    setActiveCaptureId(null);
    setSelectedId(null);
    setDraft(null);
    setCropRect(null);
    setTextInput(null);
  };

  const handleHistoryCleared = () => {
    loadSequence.current++;
    setCaptures([]);
    if (activeCaptureId) clearEditor();
    showToast('已清空截图历史');
  };

  const handleDeleteCapture = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await deleteCapture(id);
      setCaptures((items) => items.filter((item) => item.id !== id));
      if (activeCaptureId !== id) return;
      const next = captures.find((item) => item.id !== id);
      if (next) await loadImageIntoEditor(next.id);
      else {
        loadSequence.current++;
        clearEditor();
      }
    } catch {
      showToast('更新截图历史失败，请重试');
    }
  };

  const tools: Array<{ id: ToolType; label: string; key: string; icon: React.ReactNode }> = [
    { id: 'select', label: '选择/移动', key: 'V', icon: <MousePointer2 className="w-4 h-4" /> },
    { id: 'pen', label: '画笔', key: 'P', icon: <Pencil className="w-4 h-4" /> },
    { id: 'arrow', label: '箭头', key: 'A', icon: <ArrowUpRight className="w-4 h-4" /> },
    { id: 'rect', label: '矩形', key: 'R', icon: <Square className="w-4 h-4" /> },
    { id: 'ellipse', label: '椭圆', key: 'O', icon: <Circle className="w-4 h-4" /> },
    { id: 'text', label: '文字', key: 'T', icon: <Type className="w-4 h-4" /> },
    { id: 'mosaic', label: '马赛克', key: 'M', icon: <Grid2x2 className="w-4 h-4" /> },
    { id: 'crop', label: '裁剪', key: 'C', icon: <Crop className="w-4 h-4" /> },
  ];

  return (
    <div className="h-screen w-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 select-none overflow-hidden">
      {/* Top Toolbar */}
      <header className="h-14 shrink-0 px-3 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/90 flex items-center justify-between gap-2 overflow-x-auto">
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => setSidebarOpen((v) => !v)}
            className={`p-2 rounded-lg border transition cursor-pointer ${
              sidebarOpen
                ? 'bg-indigo-50 dark:bg-indigo-600/20 border-indigo-300 dark:border-indigo-500/50 text-indigo-600 dark:text-indigo-300'
                : 'bg-slate-100 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
            }`}
            title="历史截图"
          >
            <PanelLeft className="w-4 h-4" />
          </button>
          <span className="text-sm font-semibold tracking-tight hidden sm:inline">SnapCast 编辑器</span>
          {current && (
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-800/80 px-2 py-0.5 rounded-md hidden md:inline">
              {current.width} × {current.height}
            </span>
          )}
        </div>

        {/* Drawing Tools */}
        <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-950/90 p-1 rounded-xl border border-slate-200 dark:border-slate-800 shrink-0">
          {tools.map((t) => (
            <button
              key={t.id}
              onClick={() => {
                setTool(t.id);
                if (t.id !== 'crop') setCropRect(null);
              }}
              title={`${t.label} (${t.key})`}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
                tool === t.id
                  ? 'bg-indigo-600 text-white shadow'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/80 dark:hover:bg-slate-800'
              }`}
            >
              {t.icon}
              <span className="hidden xl:inline">{t.label}</span>
            </button>
          ))}
        </div>

        {/* Color & Size */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-950/80 px-2 py-1.5 rounded-xl border border-slate-200 dark:border-slate-800">
            {COLOR_PALETTE.map((c) => (
              <button
                key={c}
                onClick={() => setColor(c)}
                className={`w-4 h-4 rounded-full transition cursor-pointer ${
                  color === c ? 'ring-2 ring-offset-2 ring-offset-slate-100 dark:ring-offset-slate-950 ring-sky-500 dark:ring-sky-400 scale-110' : ''
                } ${
                  c === '#ffffff'
                    ? 'border border-slate-300 dark:border-transparent'
                    : c === '#0f172a'
                      ? 'dark:border dark:border-slate-600'
                      : ''
                }`}
                style={{ backgroundColor: c }}
                title={c}
              />
            ))}
          </div>

          <div className="flex items-center gap-0.5 bg-slate-100 dark:bg-slate-950/80 p-1 rounded-xl border border-slate-200 dark:border-slate-800">
            {STROKE_SIZES.map((s, idx) => (
              <button
                key={s.label}
                onClick={() => setSizeIdx(idx)}
                className={`px-2 py-1 rounded-lg text-[11px] transition cursor-pointer ${
                  sizeIdx === idx
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white font-medium shadow-xs dark:shadow-none'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        {/* History & Export */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            disabled={!canUndo}
            onClick={undo}
            title="撤销 (Ctrl+Z)"
            className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-35 text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <button
            disabled={!canRedo}
            onClick={redo}
            title="重做 (Ctrl+Y)"
            className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-35 text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <Redo2 className="w-4 h-4" />
          </button>
          {selectedId && (
            <button
              onClick={deleteSelected}
              title="删除选中标注 (Delete)"
              className="p-2 rounded-lg bg-rose-50 dark:bg-rose-500/20 hover:bg-rose-100 dark:hover:bg-rose-500/30 text-rose-600 dark:text-rose-300 cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}

          <div className="w-px h-6 bg-slate-200 dark:bg-slate-800 mx-1" />

          <button
            disabled={!current}
            onClick={() => void copyToClipboard()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-xs font-medium transition cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? '已复制' : '复制'}</span>
          </button>

          <button
            disabled={!current}
            onClick={() => downloadImage('png')}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 text-slate-700 dark:text-slate-100 text-xs font-medium transition cursor-pointer"
            title="下载无损 PNG"
          >
            <Download className="w-3.5 h-3.5" />
            <span>PNG</span>
          </button>

          <button
            disabled={!current}
            onClick={() => downloadImage('jpeg')}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 text-slate-700 dark:text-slate-100 text-xs font-medium transition cursor-pointer"
            title="下载压缩 JPG"
          >
            <span>JPG</span>
          </button>

          <ThemeToggle className="p-2" />
        </div>
      </header>

      {/* Body */}
      <div className="flex-1 flex min-h-0 relative">
        {/* Sidebar: Capture History */}
        {sidebarOpen && (
          <aside className="w-64 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/70 flex flex-col">
            <div className="p-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">截图历史 ({captures.length})</span>
              {captures.length > 0 && (
                <ClearHistoryButton onCleared={handleHistoryCleared} onError={showToast} />
              )}
              <label className="text-[11px] text-indigo-600 dark:text-indigo-400 hover:text-indigo-500 dark:hover:text-indigo-300 flex items-center gap-1 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>打开本地</span>
                <input type="file" accept="image/*" className="hidden" onChange={handleUploadLocal} />
              </label>
            </div>
            <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
              {captures.length === 0 ? (
                <div className="text-center py-10 text-xs text-slate-500">
                  暂无截图记录
                  <br />
                  点击插件图标开始截图，或打开本地图片
                </div>
              ) : (
                captures.map((item) => (
                  <div
                    key={item.id}
                    onClick={() => void loadImageIntoEditor(item.id).catch(() => showToast('读取截图失败'))}
                    className={`group rounded-xl overflow-hidden border transition cursor-pointer ${
                      activeCaptureId === item.id
                        ? 'border-indigo-500 bg-indigo-50/70 dark:bg-slate-800/80'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="relative aspect-video bg-slate-100 dark:bg-slate-950 overflow-hidden">
                      <img src={item.thumbnail} alt={item.title} className="w-full h-full object-cover" />
                      <button
                        onClick={(e) => void handleDeleteCapture(item.id, e)}
                        className="absolute top-1.5 right-1.5 p-1 rounded-md bg-white/90 dark:bg-slate-950/80 text-slate-600 dark:text-slate-300 hover:text-rose-500 dark:hover:text-rose-400 opacity-0 group-hover:opacity-100 transition cursor-pointer shadow-xs"
                        title="删除记录"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                    <div className="p-2">
                      <div className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">{item.title}</div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 flex items-center justify-between">
                        <span>
                          {item.width}×{item.height}
                        </span>
                        <span>{new Date(item.createdAt).toLocaleTimeString()}</span>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </aside>
        )}

        {/* Canvas Workspace */}
        <div
          ref={viewportRef}
          className="flex-1 min-w-0 overflow-auto flex p-8 bg-slate-100 dark:bg-slate-950 relative"
        >
          {!current ? (
            <div className="m-auto text-center space-y-4">
              <p className="text-slate-500 dark:text-slate-400 text-sm">当前没有打开的图片</p>
              <label className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium cursor-pointer transition">
                <Upload className="w-4 h-4" />
                <span>从本地选择图片标注</span>
                <input type="file" accept="image/*" className="hidden" onChange={handleUploadLocal} />
              </label>
            </div>
          ) : (
            <div
              className="relative m-auto shrink-0 shadow-xl shadow-slate-900/15 dark:shadow-2xl dark:shadow-black/70 ring-1 ring-slate-300/80 dark:ring-slate-700/80 checkerboard"
              style={{
                width: Math.max(1, Math.round(current.width * zoom)),
                height: Math.max(1, Math.round(current.height * zoom)),
              }}
            >
              <canvas
                ref={canvasRef}
                width={current.width}
                height={current.height}
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                onMouseLeave={handleMouseUp}
                className="block w-full h-full"
                style={{
                  cursor:
                    tool === 'select'
                      ? 'default'
                      : tool === 'text'
                        ? 'text'
                        : 'crosshair',
                }}
              />

              {/* Crop overlay */}
              {tool === 'crop' && cropRect && cropRect.width > 2 && cropRect.height > 2 && (
                <div
                  className="absolute border-2 border-sky-400 pointer-events-none"
                  style={{
                    left: cropRect.x * zoom,
                    top: cropRect.y * zoom,
                    width: cropRect.width * zoom,
                    height: cropRect.height * zoom,
                    boxShadow: '0 0 0 9999px rgba(2, 6, 23, 0.55)',
                  }}
                >
                  <div className="absolute -top-7 left-0 bg-slate-900 text-sky-300 text-[11px] font-mono px-2 py-0.5 rounded border border-sky-500/40 whitespace-nowrap">
                    {Math.round(cropRect.width)} × {Math.round(cropRect.height)}
                  </div>
                </div>
              )}

              {/* Inline text input */}
              {textInput && (
                <textarea
                  autoFocus
                  value={textInput.value}
                  onChange={(e) => setTextInput({ ...textInput, value: e.target.value })}
                  onBlur={commitText}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setTextInput(null);
                    } else if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      commitText();
                    }
                  }}
                  placeholder="输入文字..."
                  className="absolute bg-white/85 dark:bg-slate-950/70 border border-sky-500 dark:border-sky-400 rounded px-1.5 py-0.5 outline-none resize-none min-w-[140px]"
                  style={{
                    left: textInput.x * zoom,
                    top: textInput.y * zoom,
                    color,
                    fontSize: Math.max(12, STROKE_SIZES[sizeIdx].fontSize * zoom),
                    fontWeight: 600,
                    lineHeight: 1.25,
                  }}
                  rows={1}
                />
              )}
            </div>
          )}

          {/* Crop confirm floating bar */}
          {tool === 'crop' && cropRect && cropRect.width >= 8 && cropRect.height >= 8 && (
            <div className="fixed bottom-16 left-1/2 -translate-x-1/2 flex items-center gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-3 py-2 rounded-xl shadow-2xl z-30">
              <span className="text-xs text-slate-700 dark:text-slate-300 font-mono">
                {Math.round(cropRect.width)} × {Math.round(cropRect.height)} px
              </span>
              <button
                onClick={applyCrop}
                className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium cursor-pointer"
              >
                应用裁剪
              </button>
              <button
                onClick={() => setCropRect(null)}
                className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 text-xs cursor-pointer"
              >
                取消
              </button>
            </div>
          )}

          {/* Bottom Zoom Bar */}
          {current && (
            <div className="fixed bottom-4 right-5 flex items-center gap-1 bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-800 px-2 py-1 rounded-xl shadow-lg text-xs">
              <button
                onClick={() => setZoom((previous) => Math.max(0.01, Number((previous - 0.15).toFixed(2))))}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                title="缩小"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="w-12 text-center font-mono text-slate-700 dark:text-slate-200">{Math.round(zoom * 100)}%</span>
              <button
                onClick={() => setZoom((z) => Math.min(3, Number((z + 0.15).toFixed(2))))}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                title="放大"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => fitToViewport(current.width, current.height)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                title="适应屏幕"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Toast */}
          {toast && (
            <div className="fixed top-18 left-1/2 -translate-x-1/2 bg-slate-900 dark:bg-slate-800 border border-slate-700 text-white text-xs px-4 py-2 rounded-full shadow-xl z-40">
              {toast}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
