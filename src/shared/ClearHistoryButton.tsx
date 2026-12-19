import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { clearCaptures } from './storage';

const historyChannel = new BroadcastChannel('snapcast-history');

export function subscribeToHistoryClear(onClear: () => void) {
  historyChannel.addEventListener('message', onClear);
  return () => historyChannel.removeEventListener('message', onClear);
}

interface ClearHistoryButtonProps {
  onCleared: () => void;
  onError: (message: string) => void;
}

export function ClearHistoryButton({ onCleared, onError }: ClearHistoryButtonProps) {
  const [clearing, setClearing] = useState(false);

  const handleClear = async () => {
    if (!window.confirm('确定清空全部截图历史吗？删除后无法恢复。')) return;
    setClearing(true);
    try {
      await clearCaptures();
    } catch {
      onError('清空截图历史失败，请重试');
      return;
    } finally {
      setClearing(false);
    }
    onCleared();
    historyChannel.postMessage('cleared');
  };

  return (
    <button
      type="button"
      disabled={clearing}
      onClick={handleClear}
      className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer disabled:opacity-50"
    >
      <Trash2 className="w-3.5 h-3.5" />
      {clearing ? '清空中…' : '清空历史'}
    </button>
  );
}
