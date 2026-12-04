import {
  Calendar20Regular,
  CheckboxChecked20Regular,
  Folder20Regular,
  Link20Regular,
  Mail20Regular,
  NumberSymbol20Regular,
  Person20Regular,
  Phone20Regular,
  Tag20Regular,
  TagMultiple20Regular,
  TextT20Regular,
} from '@fluentui/react-icons';
import SearchableSelect from './SearchableSelect.jsx';
import FieldRow from './FieldRow.jsx';
import { field, fieldError } from './ui.js';

// The icon in front of a field, by its Notion property type.
const ICONS = {
  number: NumberSymbol20Regular,
  date: Calendar20Regular,
  checkbox: CheckboxChecked20Regular,
  select: Tag20Regular,
  status: Tag20Regular,
  multi_select: TagMultiple20Regular,
  people: Person20Regular,
  relation: Folder20Regular,
  url: Link20Regular,
  files: Link20Regular,
  email: Mail20Regular,
  phone_number: Phone20Regular,
};

/**
 * Renders the right input for one extra field, based on its Notion property
 * type. `def` is { name, type, options } from the store. The field's name is the
 * property's own (user-chosen) name, so it needs no translation: it is the tooltip, the
 * placeholder while the field is empty and the name screen readers get. A date and a
 * multi-select cannot show a placeholder, so they keep the name as a caption.
 * Pass `error={true}` to highlight the field red (required field not filled).
 */
export default function ExtraFieldInput({ def, value, onChange, disabled, error }) {
  // A required field is marked with *, as on Android.
  const label = def.required ? `${def.name} *` : def.name;
  const inputClass = `${error ? fieldError : field} w-full`;
  const common = { disabled, 'aria-label': def.name, 'aria-required': def.required || undefined };
  const text = (type, placeholder = label) => (
    <input
      type={type}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={inputClass}
      {...common}
    />
  );

  let caption = false;
  let input;
  switch (def.type) {
    case 'number':
      input = text('number');
      break;
    case 'date':
      caption = true;
      input = text('datetime-local');
      break;
    case 'checkbox':
      input = (
        <label className="flex items-center gap-2 min-h-8 text-sm cursor-pointer">
          <input
            type="checkbox"
            checked={!!value}
            onChange={(e) => onChange(e.target.checked)}
            disabled={disabled}
            className="accent-accent"
          />
          <span className={error ? 'text-danger' : 'text-fg1'}>{label}</span>
        </label>
      );
      break;
    case 'select':
    case 'status':
    case 'people':
    case 'relation': {
      const byId = def.type === 'people' || def.type === 'relation';
      const selectOpts = def.options.map((o) => ({
        value: byId ? o.id : o.name,
        label: o.name,
      }));
      input = (
        <SearchableSelect
          value={value}
          onChange={onChange}
          options={selectOpts}
          placeholder={label}
          disabled={disabled}
          error={error}
          ariaLabel={def.name}
          className="w-full"
        />
      );
      break;
    }
    case 'multi_select': {
      caption = true;
      // A value that isn't a list (not loaded yet, or stored by another version) reads as empty.
      const selected = Array.isArray(value) ? value : [];
      input = (
        <div role="group" aria-label={def.name} className={`flex flex-wrap gap-1 ${error ? 'rounded-md ring-1 ring-danger p-1' : ''}`}>
          {def.options.map((o) => {
            const active = selected.includes(o.name);
            return (
              <button
                key={o.name}
                type="button"
                aria-pressed={active}
                onClick={() =>
                  onChange(active ? selected.filter((n) => n !== o.name) : [...selected, o.name])
                }
                disabled={disabled}
                className={`min-h-6 px-2 py-0.5 rounded-md text-xs border transition-colors ${
                  active
                    ? 'bg-accent border-accent text-on-accent'
                    : 'bg-control border-stroke text-fg1 hover:bg-control-hover'
                }`}
              >
                {o.name}
              </button>
            );
          })}
        </div>
      );
      break;
    }
    case 'url':
    case 'files':
      input = text('url');
      break;
    case 'email':
      input = text('email');
      break;
    case 'phone_number':
      input = text('tel');
      break;
    default:
      input = text('text');
  }

  return (
    <FieldRow icon={ICONS[def.type] || TextT20Regular} label={label} error={error} caption={caption}>
      {input}
    </FieldRow>
  );
}
