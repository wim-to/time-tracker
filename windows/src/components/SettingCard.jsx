import { ChevronRight20Regular } from '@fluentui/react-icons';
import { card } from './ui.js';

/**
 * One card of Settings, in the Windows 11 Settings pattern: an icon, a title, an optional
 * one-line summary and something at the end. With `onClick` the whole card is a button that
 * opens a sub-page and ends in a chevron; otherwise `children` is the control it carries
 * (a switch, a drop-down list or buttons).
 */
export default function SettingCard({ icon: Icon, title, summary, onClick, buttonRef, children }) {
  const body = (
    <>
      {Icon && <Icon aria-hidden="true" className="w-5 h-5 shrink-0 text-fg1" />}
      <span className="flex-1 min-w-0 flex flex-col">
        <span data-card-title className="text-sm leading-5 text-fg1 break-words">{title}</span>
        {summary && <span className="text-xs leading-4 text-fg2 truncate">{summary}</span>}
      </span>
    </>
  );
  if (onClick) {
    return (
      <button
        type="button"
        ref={buttonRef}
        onClick={onClick}
        className={`${card} hover:bg-control-hover active:bg-control-pressed transition-colors`}
      >
        {body}
        <ChevronRight20Regular aria-hidden="true" className="w-4 h-4 shrink-0 text-fg2" />
      </button>
    );
  }
  return (
    <div className={card}>
      {body}
      {children}
    </div>
  );
}
