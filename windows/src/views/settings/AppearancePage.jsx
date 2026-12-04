import { useId } from 'react';
import { CalendarLtr20Regular, Clock20Regular, DarkTheme20Regular, LocalLanguage20Regular } from '@fluentui/react-icons';
import { useStore } from '../../store/useStore.js';
import { t } from '../../lib/i18n.js';
import { LANGUAGES } from '../../lib/settingsPages.js';
import { card, field } from '../../components/ui.js';

/** Theme, language, date format and time format; each applies as soon as it is chosen. */
export default function AppearancePage() {
  const theme = useStore((s) => s.theme);
  const locale = useStore((s) => s.locale);
  const dateFormat = useStore((s) => s.dateFormat);
  const timeFormat = useStore((s) => s.timeFormat);
  const setTheme = useStore((s) => s.setTheme);
  const setLocale = useStore((s) => s.setLocale);
  const setDateFormat = useStore((s) => s.setDateFormat);
  const setTimeFormat = useStore((s) => s.setTimeFormat);
  return (
    <>
      <SelectCard icon={DarkTheme20Regular} label={t('labelThemeMode')} value={theme} onChange={setTheme}>
        {['auto', 'light', 'dark'].map((opt) => (
          <option key={opt} value={opt}>{t(`theme_${opt}`)}</option>
        ))}
      </SelectCard>
      <SelectCard icon={LocalLanguage20Regular} label={t('labelLanguage')} value={locale} onChange={setLocale}>
        <option value="system">{t('optSystem')}</option>
        {LANGUAGES.map((l) => (
          <option key={l.value} value={l.value}>{l.name}</option>
        ))}
      </SelectCard>
      <SelectCard icon={CalendarLtr20Regular} label={t('labelDateFormat')} value={dateFormat} onChange={setDateFormat}>
        <option value="DD/MM/YYYY">DD/MM/YYYY</option>
        <option value="MM/DD/YYYY">MM/DD/YYYY</option>
        <option value="YYYY-MM-DD">YYYY-MM-DD</option>
      </SelectCard>
      <SelectCard icon={Clock20Regular} label={t('labelTimeFormat')} value={timeFormat} onChange={setTimeFormat}>
        <option value="12h">{t('opt12h')}</option>
        <option value="24h">{t('opt24h')}</option>
      </SelectCard>
    </>
  );
}

/** A setting card whose control is a drop-down list, labelled by the card's title. */
function SelectCard({ icon: Icon, label, value, onChange, children }) {
  const id = useId();
  return (
    <div className={card}>
      <Icon aria-hidden="true" className="w-5 h-5 shrink-0 text-fg1" />
      <label htmlFor={id} className="flex-1 min-w-0 text-sm leading-5 text-fg1 break-words">{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={`${field} w-[136px] shrink-0`}>
        {children}
      </select>
    </div>
  );
}
