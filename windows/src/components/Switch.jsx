import { t } from '../lib/i18n.js';

/**
 * A Fluent toggle switch for a setting that applies at once: a real button with
 * role="switch", so Space and Enter flip it and screen readers announce "on" or "off". The
 * visible On/Off text sits before the 40x20 track, as in Windows Settings; `label` is the
 * name of the setting for screen readers.
 */
export default function Switch({ checked, onChange, label, disabled = false }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked ? 'true' : 'false'}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="group shrink-0 inline-flex items-center gap-2.5 min-h-8 rounded-md text-sm text-fg1 disabled:opacity-50 disabled:pointer-events-none"
    >
      <span aria-hidden="true">{t(checked ? 'switchOn' : 'switchOff')}</span>
      <span
        aria-hidden="true"
        className={`relative w-10 h-5 rounded-full border transition-colors ${
          checked ? 'bg-accent border-accent group-hover:bg-accent-hover' : 'border-fg2 group-hover:bg-subtle-hover'
        }`}
      >
        <span
          className={`absolute top-[3px] w-3 h-3 rounded-full transition-[left] ${
            checked ? 'left-[23px] bg-on-accent' : 'left-[3px] bg-fg2'
          }`}
        />
      </span>
    </button>
  );
}
