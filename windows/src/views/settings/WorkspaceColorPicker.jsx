import { useState } from 'react';
import { Checkmark16Filled } from '@fluentui/react-icons';
import { t } from '../../lib/i18n.js';
import { getWorkspaceColorVariants } from '../../lib/color.js';
import { button, field } from '../../components/ui.js';

const PRESET_PALETTE = [
  '#ef4444', '#f97316', '#eab308', '#22c55e',
  '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899',
];

// The chosen swatch gets a ring in the text colour, visible on the light and the dark dialog.
const swatch = (selected) =>
  `w-7 h-7 rounded-full flex items-center justify-center ring-offset-2 ring-offset-dialog ${
    selected ? 'ring-2 ring-fg1' : 'hover:ring-2 hover:ring-stroke-strong'
  }`;

/** A workspace's color: none, one of eight swatches (each shown in its light and dark shade) or a hex code. */
export default function WorkspaceColorPicker({ value, onChange }) {
  const [customHex, setCustomHex] = useState(
    value && !PRESET_PALETTE.includes(value) ? value : ''
  );

  const applyCustom = () => {
    const hex = customHex.trim().startsWith('#') ? customHex.trim() : `#${customHex.trim()}`;
    if (/^#[0-9a-fA-F]{6}$/.test(hex)) onChange(hex);
  };

  const trimmed = customHex.trim();
  const customValid = /^#?[0-9a-fA-F]{6}$/.test(trimmed);
  const customVariants = customValid
    ? getWorkspaceColorVariants(trimmed.startsWith('#') ? trimmed : `#${trimmed}`)
    : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2.5 items-center px-1">
        {/* None swatch */}
        <button
          type="button"
          onClick={() => onChange('')}
          title={t('colorNone')}
          aria-label={t('colorNone')}
          aria-pressed={!value}
          className={`${swatch(!value)} bg-control border border-stroke-strong text-fg1`}
        >
          {!value && <Checkmark16Filled aria-hidden="true" className="w-4 h-4" />}
        </button>
        {PRESET_PALETTE.map((hex) => {
          const { light, dark } = getWorkspaceColorVariants(hex);
          return (
            <button
              key={hex}
              type="button"
              onClick={() => { onChange(hex); setCustomHex(''); }}
              title={hex}
              aria-label={hex}
              aria-pressed={value === hex}
              style={{ background: `linear-gradient(to right, ${light} 50%, ${dark} 50%)` }}
              className={`${swatch(value === hex)} text-white`}
            >
              {value === hex && <Checkmark16Filled aria-hidden="true" className="w-4 h-4" />}
            </button>
          );
        })}
      </div>
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={customHex}
          onChange={(e) => setCustomHex(e.target.value)}
          placeholder="#RRGGBB"
          aria-label="#RRGGBB"
          className={`${field} flex-1 font-mono`}
          onKeyDown={(e) => e.key === 'Enter' && applyCustom()}
        />
        {customHex && (
          <span
            aria-hidden="true"
            className="w-6 h-6 rounded-full border border-stroke shrink-0"
            style={
              customVariants
                ? { background: `linear-gradient(to right, ${customVariants.light} 50%, ${customVariants.dark} 50%)` }
                : { backgroundColor: 'transparent' }
            }
          />
        )}
        <button type="button" onClick={applyCustom} disabled={!trimmed} className={button}>
          {t('btnApplyColor')}
        </button>
      </div>
    </div>
  );
}
