import { useEffect } from 'react';
import { useStore } from './store/useStore.js';
import Timer from './views/Timer.jsx';
import Settings from './views/Settings.jsx';
import Toasts from './components/Toasts.jsx';

export default function App() {
  const view = useStore((s) => s.view);
  const init = useStore((s) => s.init);
  const accountEpoch = useStore((s) => s.accountEpoch);

  useEffect(() => {
    init();
  }, [init]);

  // "Stop timer" from the tray menu: unsaved edits are written first, as with the Stop button.
  useEffect(() => {
    return window.notionAPI.onTrayStopTimer(() => {
      useStore.getState().stopTimerFromTray();
    });
  }, []);

  // A new version is downloaded in the background (installed app only)
  useEffect(() => {
    const api = window.notionAPI;
    const show = (version) => useStore.getState().showUpdateReady(version);
    api.updateReady().then((version) => version && show(version)).catch(() => {});
    return api.onUpdateReady(show);
  }, []);

  return (
    <div className="h-full flex flex-col">
      {view === 'settings' ? <Settings /> : <Timer key={accountEpoch} />}
      <Toasts />
    </div>
  );
}
