import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store/useStore.js';
import { resolvedLocale, t } from '../lib/i18n.js';
import { escapeGoesBack, hubSummaries, settingsBack, settingsPage } from '../lib/settingsPages.js';
import SettingCard from '../components/SettingCard.jsx';
import Switch from '../components/Switch.jsx';
import SettingsPage from './settings/SettingsPage.jsx';
import NotionPage from './settings/NotionPage.jsx';
import WorkspacesPage from './settings/WorkspacesPage.jsx';
import EntryActionsPage from './settings/EntryActionsPage.jsx';
import AppearancePage from './settings/AppearancePage.jsx';
import SyncPage from './settings/SyncPage.jsx';
import {
  ArrowSync20Regular,
  Briefcase20Regular,
  Color20Regular,
  Key20Regular,
  Link20Regular,
  Power20Regular,
  WindowArrowUp20Regular,
} from '@fluentui/react-icons';

// The hub's cards that open a sub-page: its icon, the string of its title and the page itself.
const PAGES = {
  notion: { icon: Key20Regular, title: 'labelNotionAccount', Page: NotionPage },
  workspaces: { icon: Briefcase20Regular, title: 'labelWorkspaces', Page: WorkspacesPage },
  entryActions: { icon: Link20Regular, title: 'labelNotionActions', Page: EntryActionsPage },
  appearance: { icon: Color20Regular, title: 'labelTheme', Page: AppearancePage },
  sync: { icon: ArrowSync20Regular, title: 'labelSync', Page: SyncPage },
};

/**
 * Settings: a hub of setting cards (Windows 11 Settings pattern). Five cards open a sub-page,
 * the two under "Windows" carry their switch. Back (the arrow, or Escape) leads from a
 * sub-page to the hub and from the hub to the timer.
 */
export default function Settings() {
  const setView = useStore((s) => s.setView);
  // Read so the header and the hub are drawn again in the new language when it changes.
  useStore((s) => s.locale);
  const [page, setPage] = useState(null);
  const accountEpoch = useStore((s) => s.accountEpoch);
  // The card whose page was just left gets the focus back, so the keyboard stays where it was.
  const [returnedFrom, setReturnedFrom] = useState(null);
  const cardRefs = useRef({});

  const goBack = () => {
    const target = settingsBack(page);
    if (target.view === 'timer') setView('timer');
    else {
      setReturnedFrom(page);
      setPage(target.page);
    }
  };
  const goBackRef = useRef(goBack);
  goBackRef.current = goBack;

  useEffect(() => {
    const onKeyDown = (e) => {
      const overlayOpen = !!document.querySelector('[role="dialog"], [data-flyout]');
      const modified = e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey;
      if (!escapeGoesBack({ key: e.key, targetTag: e.target?.tagName, overlayOpen, modified })) return;
      e.preventDefault();
      goBackRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (page) document.querySelector('[data-settings-back]')?.focus();
    else if (returnedFrom) cardRefs.current[returnedFrom]?.focus();
  }, [page, returnedFrom]);

  const current = settingsPage(page);
  if (current) {
    const { title, Page } = PAGES[current];
    return (
      <SettingsPage title={t(title)} onBack={goBack}>
        <Page key={accountEpoch} />
      </SettingsPage>
    );
  }
  return (
    <SettingsPage onBack={goBack}>
      <Hub onOpen={setPage} cardRefs={cardRefs} />
    </SettingsPage>
  );
}

function Hub({ onOpen, cardRefs }) {
  const summaries = hubSummaries(
    {
      notionAccount: useStore((s) => s.notionAccount),
      workspaces: useStore((s) => s.workspaces),
      showNotionLink: useStore((s) => s.showNotionLink),
      showArchiveAction: useStore((s) => s.showArchiveAction),
      theme: useStore((s) => s.theme),
      locale: useStore((s) => s.locale),
      resolvedLocale: resolvedLocale(),
      dateFormat: useStore((s) => s.dateFormat),
      timeFormat: useStore((s) => s.timeFormat),
      syncEnabled: useStore((s) => s.syncEnabled),
    },
    t
  );
  const alwaysOnTop = useStore((s) => s.alwaysOnTop);
  const startWithWindows = useStore((s) => s.startWithWindows);
  const toggleAlwaysOnTop = useStore((s) => s.toggleAlwaysOnTop);
  const toggleStartWithWindows = useStore((s) => s.toggleStartWithWindows);

  return (
    <>
      {Object.entries(PAGES).map(([id, { icon, title }]) => (
        <SettingCard
          key={id}
          icon={icon}
          title={t(title)}
          summary={summaries[id]}
          onClick={() => onOpen(id)}
          buttonRef={(el) => { cardRefs.current[id] = el; }}
        />
      ))}

      <h2 className="text-sm leading-5 font-semibold text-fg1 mt-3 mb-1 px-1">{t('groupWindows')}</h2>
      <SettingCard icon={WindowArrowUp20Regular} title={t('labelAlwaysOnTop')}>
        <Switch checked={alwaysOnTop} onChange={toggleAlwaysOnTop} label={t('labelAlwaysOnTop')} />
      </SettingCard>
      <SettingCard icon={Power20Regular} title={t('labelStartWithWindows')}>
        <Switch checked={startWithWindows} onChange={toggleStartWithWindows} label={t('labelStartWithWindows')} />
      </SettingCard>
    </>
  );
}
