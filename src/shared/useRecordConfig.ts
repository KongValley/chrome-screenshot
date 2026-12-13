import { useEffect, useState } from 'react';
import { loadRecordConfig, RECORD_CONFIG_KEY, saveRecordConfig } from './storage';
import { DEFAULT_RECORD_CONFIG, RecordConfig } from './types';

export function useRecordConfig() {
  const [config, setConfig] = useState<RecordConfig>(DEFAULT_RECORD_CONFIG);
  const [ready, setReady] = useState(false);
  const [saveError, setSaveError] = useState(false);

  useEffect(() => {
    let pending = true;
    const onChange = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== 'local' || !changes[RECORD_CONFIG_KEY]) return;
      pending = false;
      setConfig({ ...DEFAULT_RECORD_CONFIG, ...changes[RECORD_CONFIG_KEY].newValue });
      setReady(true);
      setSaveError(false);
    };
    chrome.storage.onChanged.addListener(onChange);
    void loadRecordConfig().then((saved) => {
      if (!pending) return;
      setConfig(saved);
      setReady(true);
    });
    return () => {
      pending = false;
      chrome.storage.onChanged.removeListener(onChange);
    };
  }, []);

  const updateConfig = (patch: Partial<RecordConfig>) => {
    const next = { ...config, ...patch };
    setConfig(next);
    void saveRecordConfig(next).catch(() => setSaveError(true));
  };

  return { config, ready, updateConfig, saveError };
}
