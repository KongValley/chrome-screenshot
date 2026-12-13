let timerId = null;

self.onmessage = (e) => {
  const { cmd, intervalMs } = e.data || {};
  if (cmd === 'start') {
    if (timerId !== null) clearInterval(timerId);
    timerId = setInterval(() => self.postMessage('tick'), intervalMs || 33);
  } else if (cmd === 'stop') {
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
  }
};
