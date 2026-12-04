import { useState } from 'react';
import { ArrowSync20Regular } from '@fluentui/react-icons';
import { useStore } from '../../store/useStore.js';
import { t } from '../../lib/i18n.js';
import SettingCard from '../../components/SettingCard.jsx';
import Switch from '../../components/Switch.jsx';
import MessageBar from '../../components/MessageBar.jsx';
import { buttonSubtle, buttonSubtleDanger } from '../../components/ui.js';
import { Caption } from './SettingsPage.jsx';

/** Settings sync through the sign-in server: the switch, and deleting the copy on the server. */
export default function SyncPage() {
  const signedIn = useStore((s) => !!s.notionAccount);
  const syncEnabled = useStore((s) => s.syncEnabled);
  const syncing = useStore((s) => s.syncing);
  const syncError = useStore((s) => s.syncError);
  const setSyncEnabled = useStore((s) => s.setSyncEnabled);
  const deleteSyncedSettings = useStore((s) => s.deleteSyncedSettings);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const active = syncEnabled && signedIn;

  return (
    <>
      {!signedIn && <MessageBar intent="info" className="mb-1">{t('warnNotSignedIn')}</MessageBar>}
      <SettingCard icon={active && syncing ? SyncingIcon : ArrowSync20Regular} title={t('labelSyncEnabled')}>
        <Switch checked={syncEnabled} onChange={setSyncEnabled} label={t('labelSyncEnabled')} disabled={!signedIn} />
      </SettingCard>
      {active && syncError && <MessageBar intent="error" className="mt-1">{syncError}</MessageBar>}
      <Caption className="mt-1">{t('syncHint')}</Caption>
      {signedIn && (
        confirmingDelete ? (
          <div className="mt-2 flex flex-col gap-2">
            <MessageBar intent="warning">{t('confirmDeleteSync')}</MessageBar>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setConfirmingDelete(false);
                  deleteSyncedSettings();
                }}
                className={buttonSubtleDanger}
              >
                {t('btnDeleteSync')}
              </button>
              <button type="button" onClick={() => setConfirmingDelete(false)} className={buttonSubtle}>
                {t('btnCancel')}
              </button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirmingDelete(true)} className={`${buttonSubtleDanger} self-start mt-2`}>
            {t('btnDeleteSync')}
          </button>
        )
      )}
    </>
  );
}

function SyncingIcon() {
  return <ArrowSync20Regular aria-hidden="true" className="w-5 h-5 shrink-0 text-fg1 animate-spin" />;
}
