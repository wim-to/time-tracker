import { CheckmarkCircle20Regular } from '@fluentui/react-icons';
import { useStore } from '../../store/useStore.js';
import { t } from '../../lib/i18n.js';
import SettingCard from '../../components/SettingCard.jsx';
import { button, buttonPrimary, buttonSubtle } from '../../components/ui.js';
import { Caption } from './SettingsPage.jsx';

/** The Notion sign-in: sign in, choose pages again, cancel a sign-in that is waiting, sign out. */
export default function NotionPage() {
  const notionAccount = useStore((s) => s.notionAccount);
  const signingIn = useStore((s) => s.signingIn);
  const signIn = useStore((s) => s.signIn);
  const cancelSignIn = useStore((s) => s.cancelSignIn);
  const signOut = useStore((s) => s.signOut);

  const cancel = signingIn && (
    <button type="button" onClick={cancelSignIn} className={buttonSubtle}>
      {t('btnCancel')}
    </button>
  );

  if (!notionAccount) {
    return (
      <>
        <Caption className="mb-2">{t('signInHint')}</Caption>
        <div className="flex flex-wrap items-center gap-2 px-1">
          <button type="button" onClick={signIn} disabled={signingIn} className={buttonPrimary}>
            {signingIn ? t('signInWaiting') : t('btnSignIn')}
          </button>
          {cancel}
        </div>
      </>
    );
  }
  return (
    <>
      <SettingCard
        icon={SignedInIcon}
        title={t('signedInTo').replace('{workspace}', notionAccount.workspaceName || 'Notion')}
      />
      <div className="flex flex-wrap items-center gap-2 mt-2 px-1">
        <button type="button" onClick={signIn} disabled={signingIn} className={button}>
          {signingIn ? t('signInWaiting') : t('btnChoosePages')}
        </button>
        {cancel}
        <button type="button" onClick={signOut} disabled={signingIn} className={button}>
          {t('btnSignOut')}
        </button>
      </div>
      <Caption className="mt-1">{t('titleChoosePages')}</Caption>
    </>
  );
}

function SignedInIcon() {
  return <CheckmarkCircle20Regular aria-hidden="true" className="w-5 h-5 shrink-0 text-success" />;
}
