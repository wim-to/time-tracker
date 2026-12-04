import { ArrowLeft20Regular, ChevronRight20Regular } from '@fluentui/react-icons';
import { t } from '../../lib/i18n.js';
import { iconButton } from '../../components/ui.js';

/**
 * The frame of the Settings hub and of each sub-page: a header with the back arrow and the
 * title, and the scrolling content below. A sub-page (`title` given) shows the breadcrumb
 * "Settings › title"; its first part also leads back to the hub.
 */
export default function SettingsPage({ title, onBack, children }) {
  return (
    <div className="flex flex-col h-full min-h-0">
      <header className="h-[52px] shrink-0 flex items-center gap-2 px-3">
        <button
          type="button"
          onClick={onBack}
          title={t('titleBack')}
          aria-label={t('titleBack')}
          data-settings-back
          className={`${iconButton} text-fg1`}
        >
          <ArrowLeft20Regular aria-hidden="true" className="w-5 h-5" />
        </button>
        {title ? (
          <div className="flex-1 min-w-0 flex items-center gap-1 text-base leading-[22px]">
            <button
              type="button"
              onClick={onBack}
              className="shrink min-w-0 truncate rounded-md text-fg2 hover:text-fg1"
            >
              {t('settingsTitle')}
            </button>
            <ChevronRight20Regular aria-hidden="true" className="w-4 h-4 shrink-0 text-fg2" />
            <h1 className="shrink-0 max-w-full truncate font-semibold text-fg1">{title}</h1>
          </div>
        ) : (
          <h1 className="flex-1 min-w-0 truncate text-xl leading-7 font-semibold text-fg1">{t('settingsTitle')}</h1>
        )}
      </header>
      <div className="flex-1 min-h-0 overflow-y-auto px-3 pb-3 flex flex-col gap-1">{children}</div>
    </div>
  );
}

/** A caption under a card or a group of controls. */
export function Caption({ children, className = '' }) {
  return <p className={`text-xs leading-4 text-fg2 px-1 ${className}`}>{children}</p>;
}
