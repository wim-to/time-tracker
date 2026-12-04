import { CheckmarkCircle20Regular, ErrorCircle20Regular, Info20Regular, Warning20Regular } from '@fluentui/react-icons';

const INTENTS = {
  info: { Icon: Info20Regular, box: 'bg-info-bg border-info-stroke', icon: 'text-fg2' },
  success: { Icon: CheckmarkCircle20Regular, box: 'bg-success-bg border-success-stroke', icon: 'text-success' },
  warning: { Icon: Warning20Regular, box: 'bg-warning-bg border-warning-stroke', icon: 'text-warning' },
  error: { Icon: ErrorCircle20Regular, box: 'bg-danger-bg border-danger-stroke', icon: 'text-danger' },
};

/**
 * A Fluent message bar for a warning, error or note that belongs in the page (not a toast):
 * an icon, an optional short bold `title`, the message, and an optional action
 * ({ label, onClick }) at the end. Errors are announced at once, the others politely.
 */
export default function MessageBar({ intent = 'info', title, action, children, className = '' }) {
  const { Icon, box, icon } = INTENTS[intent] || INTENTS.info;
  return (
    <div
      role={intent === 'error' ? 'alert' : 'status'}
      className={`flex items-start gap-2 rounded-md border px-3 py-2 text-xs leading-4 text-fg1 ${box} ${className}`}
    >
      <Icon aria-hidden="true" className={`w-4 h-4 shrink-0 ${icon}`} />
      <div className="flex-1 min-w-0 break-words">
        {title && <span className="font-semibold">{title} </span>}
        {children}
      </div>
      {action && (
        <button
          type="button"
          onClick={action.onClick}
          className="shrink-0 -my-1 h-6 px-2 rounded-md border border-stroke bg-control hover:bg-control-hover active:bg-control-pressed text-xs font-semibold text-fg1"
        >
          {action.label}
        </button>
      )}
    </div>
  );
}
