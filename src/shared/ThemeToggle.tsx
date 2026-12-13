import { Moon, Sun } from 'lucide-react';
import { useTheme } from './useTheme';

interface ThemeToggleProps {
  className?: string;
  showLabel?: boolean;
}

export function ThemeToggle({ className = '', showLabel = false }: ThemeToggleProps) {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === 'dark';
  const label = isDark ? '浅色' : '深色';
  const title = isDark ? '切换到浅色模式' : '切换到深色模式';

  return (
    <button
      type="button"
      onClick={toggleTheme}
      title={title}
      aria-label={title}
      className={`inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 transition cursor-pointer ${
        showLabel ? 'px-2.5 py-1.5 text-xs font-medium' : 'p-1.5'
      } ${className}`}
    >
      {isDark ? (
        <Sun className="w-3.5 h-3.5 text-amber-400" />
      ) : (
        <Moon className="w-3.5 h-3.5 text-indigo-500" />
      )}
      {showLabel && <span>{label}</span>}
    </button>
  );
}
