import { useEffect } from 'react';
import { useStore } from './store/useStore.js';
import Timer from './views/Timer.jsx';
import Settings from './views/Settings.jsx';
import Toasts from './components/Toasts.jsx';

export default function App() {
  const view = useStore((s) => s.view);
  const init = useStore((s) => s.init);

  useEffect(() => {
    init();
  }, [init]);

  // "Stop timer" from the tray menu
  useEffect(() => {
    return window.notionAPI.onTrayStopTimer(() => {
      useStore.getState().stopTimer();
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
      {view === 'settings' ? <Settings /> : <Timer />}
      <Toasts />
    </div>
  );
}
