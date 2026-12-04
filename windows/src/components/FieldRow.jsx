/**
 * One field of the timer with an icon in front of it instead of a text label above it. The
 * icon and the tooltip (`label`, on the whole row) say what the field is; the field itself
 * must carry the same name for screen readers (aria-label). With `caption` the name is also
 * shown as small text above the field, for fields that cannot show a placeholder.
 */
export default function FieldRow({ icon: Icon, label, error = false, caption = false, children }) {
  return (
    <div className={`flex gap-3 ${caption ? 'items-start' : 'items-center'}`} title={label}>
      <Icon aria-hidden="true" className={`w-5 h-5 shrink-0 ${caption ? 'mt-[22px]' : ''} ${error ? 'text-danger' : 'text-fg2'}`} />
      <div className="flex-1 min-w-0">
        {caption && <div className={`text-xs leading-4 mb-0.5 ${error ? 'text-danger' : 'text-fg2'}`}>{label}</div>}
        {children}
      </div>
    </div>
  );
}
