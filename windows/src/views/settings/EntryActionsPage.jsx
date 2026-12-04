import { Archive20Regular, Open20Regular } from '@fluentui/react-icons';
import { useStore } from '../../store/useStore.js';
import { t } from '../../lib/i18n.js';
import SettingCard from '../../components/SettingCard.jsx';
import Switch from '../../components/Switch.jsx';
import { Caption } from './SettingsPage.jsx';

/** Which extra actions the rows of active and recent timers show. */
export default function EntryActionsPage() {
  const showNotionLink = useStore((s) => s.showNotionLink);
  const showArchiveAction = useStore((s) => s.showArchiveAction);
  const setShowNotionLink = useStore((s) => s.setShowNotionLink);
  const setShowArchiveAction = useStore((s) => s.setShowArchiveAction);
  return (
    <>
      <SettingCard icon={Open20Regular} title={t('labelShowNotionLink')}>
        <Switch checked={showNotionLink} onChange={setShowNotionLink} label={t('labelShowNotionLink')} />
      </SettingCard>
      <SettingCard icon={Archive20Regular} title={t('labelShowArchiveAction')}>
        <Switch checked={showArchiveAction} onChange={setShowArchiveAction} label={t('labelShowArchiveAction')} />
      </SettingCard>
      <Caption className="mt-1">{t('hintNotionActions')}</Caption>
    </>
  );
}
