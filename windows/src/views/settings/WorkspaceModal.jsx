import { useEffect, useState } from 'react';
import { Add20Regular, ArrowClockwise20Regular, Dismiss20Regular } from '@fluentui/react-icons';
import { useStore } from '../../store/useStore.js';
import { propertiesByType, statusOptions } from '../../lib/schema.js';
import { WRITABLE_EXTRA_TYPES } from '../../lib/notionValues.js';
import { t } from '../../lib/i18n.js';
import { errorMessage } from '../../lib/errors.js';
import SearchableSelect from '../../components/SearchableSelect.jsx';
import MessageBar from '../../components/MessageBar.jsx';
import { button, buttonPrimary, dialog, dialogBackdrop, field, iconButtonSmall } from '../../components/ui.js';
import WorkspaceColorPicker from './WorkspaceColorPicker.jsx';

const EMPTY_SELECTION = {
  timeEntryDateProp: '',
  timeEntryStatusProp: '',
  timeEntryStatusRunning: '',
  timeEntryStatusDone: '',
};

const MAX_EXTRA_PROPS = 5;

/** Add (no `workspace` prop) or edit (`workspace` provided) a workspace. */
export default function WorkspaceModal({ workspace: current, onClose }) {
  // As it was when the dialog opened: what the form holds is compared with that when it is saved.
  const [workspace] = useState(current);
  const addWorkspace = useStore((s) => s.addWorkspace);
  const updateWorkspace = useStore((s) => s.updateWorkspace);
  const addToast = useStore((s) => s.addToast);

  const [name, setName] = useState(workspace?.name || '');
  const [timeEntriesDbId, setTimeEntriesDbId] = useState(workspace?.timeEntriesDbId || '');
  const [roundingMinutes, setRoundingMinutes] = useState(
    workspace?.roundingMinutes ?? (workspace?.roundingEnabled === false ? 0 : 15)
  );
  const [sel, setSel] = useState({ ...EMPTY_SELECTION, ...(workspace?.propertyMap || {}) });
  const [extraProps, setExtraProps] = useState(
    (workspace?.extraProps || []).map((ep) =>
      typeof ep === 'string' ? { propName: ep, required: false } : ep
    )
  );
  const [color, setColor] = useState(workspace?.color || '');
  const [descriptionRequired, setDescriptionRequired] = useState(!!workspace?.descriptionRequired);

  // Database list, fetched once per modal lifetime (Retry/Refresh re-fetches)
  const [dbs, setDbs] = useState({ loading: true, error: null, items: [] });
  // Schema of the selected Time Entries database
  const [teSchema, setTeSchema] = useState({ loading: false, error: null, schema: null });

  const setProp = (key, value) => setSel((s) => ({ ...s, [key]: value }));

  const loadDatabases = async () => {
    setDbs({ loading: true, error: null, items: [] });
    try {
      const items = await window.notionAPI.searchDatabases();
      setDbs({ loading: false, error: null, items });
    } catch (err) {
      setDbs({ loading: false, error: errorMessage(err), items: [] });
    }
  };

  useEffect(() => {
    loadDatabases();
  }, []);

  // Load the Time Entries schema whenever that database changes. Selections
  // that don't exist in the freshly loaded schema are cleared so a stale
  // property name can never be saved.
  const loadTeSchema = async (dbId) => {
    setTeSchema({ loading: true, error: null, schema: null });
    try {
      const schema = await window.notionAPI.getDatabaseSchema(dbId);
      setTeSchema({ loading: false, error: null, schema });
      setSel((s) => validateTeSelection(s, schema));
      // Drop extra fields that don't exist (or aren't writable) in this schema
      setExtraProps((prev) =>
        prev.filter(
          (ep) =>
            !ep.propName ||
            (schema[ep.propName] && WRITABLE_EXTRA_TYPES.includes(schema[ep.propName].type))
        )
      );
    } catch (err) {
      setTeSchema({ loading: false, error: errorMessage(err), schema: null });
    }
  };

  useEffect(() => {
    if (timeEntriesDbId) loadTeSchema(timeEntriesDbId);
    else setTeSchema({ loading: false, error: null, schema: null });
  }, [timeEntriesDbId]);



  const teDateOpts = teSchema.schema ? propertiesByType(teSchema.schema, 'date') : [];
  const teStatusOpts = teSchema.schema ? propertiesByType(teSchema.schema, 'status') : [];
  const teStatusOptions = teSchema.schema
    ? statusOptions(teSchema.schema, sel.timeEntryStatusProp)
    : [];
  // The running and ended statuses must differ, so each dropdown hides the
  // option already chosen in the other.
  const teRunningOptions = teStatusOptions.filter((o) => o.name !== sel.timeEntryStatusDone);
  const teDoneOptions = teStatusOptions.filter((o) => o.name !== sel.timeEntryStatusRunning);

  // Candidates for an extra-field row: writable types, minus the managed
  // properties and the names already chosen in other rows
  const extraCandidates = (rowIndex) => {
    if (!teSchema.schema) return [];
    const taken = new Set([
      sel.timeEntryDateProp,
      sel.timeEntryStatusProp,
      ...extraProps
        .filter((_, i) => i !== rowIndex)
        .map((ep) => ep.propName)
        .filter(Boolean),
    ]);
    return Object.entries(teSchema.schema)
      .filter(([propName, prop]) => WRITABLE_EXTRA_TYPES.includes(prop.type) && !taken.has(propName))
      .map(([propName, prop]) => ({ name: propName, type: prop.type }));
  };

  const complete =
    !!name.trim() &&
    !!timeEntriesDbId &&
    !!teSchema.schema &&
    !!sel.timeEntryDateProp &&
    !!sel.timeEntryStatusProp &&
    !!sel.timeEntryStatusRunning &&
    !!sel.timeEntryStatusDone &&
    sel.timeEntryStatusRunning !== sel.timeEntryStatusDone;

  const handleSave = async () => {
    if (!complete) return;
    const relPropName = propertiesByType(teSchema.schema, 'relation')[0]?.name ?? '';
    const titlePropName = propertiesByType(teSchema.schema, 'title')[0]?.name ?? '';
    const projectsDbId = teSchema.schema[relPropName]?.relation?.database_id ?? '';
    // Fields this form doesn't edit (and anything the Android app stores that
    // this app doesn't know about) are carried over from the saved workspace,
    // so editing here never strips them from the synced configuration.
    const saved = {
      ...(workspace || {}),
      id: workspace?.id || crypto.randomUUID(),
      name: name.trim(),
      color: color.trim(),
      timeEntriesDbId,
      projectsDbId,
      roundingMinutes,
      descriptionRequired,
      propertyMap: {
        timeEntryTitleProp: titlePropName,
        timeEntryDateProp: sel.timeEntryDateProp,
        timeEntryStatusProp: sel.timeEntryStatusProp,
        timeEntryStatusRunning: sel.timeEntryStatusRunning,
        timeEntryStatusDone: sel.timeEntryStatusDone,
        timeEntryRelationProp: relPropName,
      },
      // Keeps each row's other fields, notably the default value set in the
      // Android app, which this form has no input for. A row whose property
      // was changed here starts fresh (see the field picker below), so a
      // default never carries over to a different property.
      extraProps: extraProps.filter((ep) => !!ep.propName).map((ep) => ({
        ...ep,
        propName: ep.propName,
        required: !!ep.required,
      })),
      presets: workspace?.presets || [],
    };
    if (workspace) {
      await updateWorkspace(saved, workspace);
    } else {
      await addWorkspace(saved);
      addToast({ type: 'success', message: t('toastProjectAdded').replace('{name}', saved.name) });
    }
    onClose();
  };

  const dbOptions = dbs.items.map((db) => ({ value: db.id, label: db.name }));

  const roundingOptions = [
    { value: '0', label: t('roundingOff') },
    { value: '5', label: t('rounding5') },
    { value: '10', label: t('rounding10') },
    { value: '15', label: t('rounding15') },
  ];

  return (
    <div className={`${dialogBackdrop} z-40`} role="dialog" aria-modal="true" aria-labelledby="workspace-modal-title">
      <div className={`${dialog} max-h-full overflow-y-auto flex flex-col gap-4`}>
        <h2 id="workspace-modal-title" className="text-base leading-[22px] font-semibold">
          {workspace ? t('modalTitleEditWorkspace') : t('modalTitleAddWorkspace')}
        </h2>

        {/* Name */}
        <Field label={t('labelWorkspaceName')} htmlFor="workspace-name">
          <input
            id="workspace-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={`${field} w-full`}
          />
        </Field>

        {/* Time Entries database */}
        {dbs.error && (
          <MessageBar intent="error" title={t('errorLoadingDatabases')} action={{ label: t('btnRetry'), onClick: loadDatabases }}>
            {dbs.error}
          </MessageBar>
        )}
        {!dbs.loading && !dbs.error && dbs.items.length === 0 && (
          <MessageBar intent="warning">{t('noDatabasesFound')}</MessageBar>
        )}
        <div>
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs text-fg2">{t('labelTimeEntriesDb')}</span>
            <button
              type="button"
              onClick={loadDatabases}
              disabled={dbs.loading}
              className="text-xs text-fg2 hover:text-fg1 disabled:opacity-50 flex items-center gap-1 rounded-md px-1"
            >
              <ArrowClockwise20Regular aria-hidden="true" className="w-3.5 h-3.5" /> {t('btnRefreshDatabases')}
            </button>
          </div>
          <SearchableSelect
            value={timeEntriesDbId}
            onChange={setTimeEntriesDbId}
            options={dbOptions}
            placeholder={dbs.loading ? t('loadingDatabases') : t('placeholderSelectDatabase')}
            disabled={dbs.loading || !!dbs.error}
            loading={dbs.loading}
            ariaLabel={t('labelTimeEntriesDb')}
            className="w-full"
          />
          <p className="text-xs text-fg2 mt-1">{t('hintTimeEntriesDb')}</p>
        </div>

        {/* Time entry properties */}
        {timeEntriesDbId && (
          <div className="flex flex-col gap-3 border-t border-stroke pt-3">
            {teSchema.error && (
              <MessageBar
                intent="error"
                title={t('errorLoadingSchema')}
                action={{ label: t('btnRetry'), onClick: () => loadTeSchema(timeEntriesDbId) }}
              >
                {teSchema.error}
              </MessageBar>
            )}
            <PropSelect
              label={t('labelTimeEntryDateProp')}
              hint={t('hintTimeEntryDateProp')}
              loading={teSchema.loading}
              options={teDateOpts}
              value={sel.timeEntryDateProp}
              onChange={(v) => setProp('timeEntryDateProp', v)}
            />
            <PropSelect
              label={t('labelTimeEntryStatusProp')}
              hint={t('hintTimeEntryStatusProp')}
              loading={teSchema.loading}
              options={teStatusOpts}
              value={sel.timeEntryStatusProp}
              onChange={(v) =>
                // Changing the status field invalidates the chosen options
                setSel((s) => ({
                  ...s,
                  timeEntryStatusProp: v,
                  timeEntryStatusRunning: '',
                  timeEntryStatusDone: '',
                }))
              }
            />
            {sel.timeEntryStatusProp && (
              <div className="ml-4 flex flex-col gap-3">
                <PropSelect
                  label={t('labelTimeEntryStatusRunning')}
                  hint={t('hintTimeEntryStatusRunning')}
                  loading={teSchema.loading}
                  options={teRunningOptions}
                  value={sel.timeEntryStatusRunning}
                  onChange={(v) => setProp('timeEntryStatusRunning', v)}
                />
                <PropSelect
                  label={t('labelTimeEntryStatusDone')}
                  hint={t('hintTimeEntryStatusDone')}
                  loading={teSchema.loading}
                  options={teDoneOptions}
                  value={sel.timeEntryStatusDone}
                  onChange={(v) => setProp('timeEntryStatusDone', v)}
                />
              </div>
            )}
          </div>
        )}

        {/* Extra fields (optional, max 5) */}
        {timeEntriesDbId && teSchema.schema && (
          <div className="flex flex-col gap-2 border-t border-stroke pt-3">
            <p className="text-xs font-semibold text-fg1">{t('sectionExtraFields')}</p>
            <p className="text-xs text-fg2">{t('hintExtraFields')}</p>
            {extraProps.map((ep, i) => {
              const candidateOptions = extraCandidates(i).map((c) => ({
                value: c.name,
                label: `${c.name} (${c.type})`,
              }));
              return (
                <div key={i} className="flex items-center gap-2">
                  <SearchableSelect
                    value={ep.propName}
                    onChange={(v) =>
                      setExtraProps((prev) =>
                        prev.map((p, j) =>
                          j === i ? { propName: v, required: p.required } : p
                        )
                      )
                    }
                    options={candidateOptions}
                    placeholder={t('placeholderSelectField')}
                    ariaLabel={t('placeholderSelectField')}
                    className="flex-1 min-w-0"
                  />
                  <label className="flex items-center gap-1 text-xs text-fg2 shrink-0 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!!ep.required}
                      onChange={(e) =>
                        setExtraProps((prev) =>
                          prev.map((p, j) => (j === i ? { ...p, required: e.target.checked } : p))
                        )
                      }
                      className="accent-accent"
                    />
                    {t('labelRequiredField')}
                  </label>
                  <button
                    type="button"
                    onClick={() => setExtraProps((prev) => prev.filter((_, j) => j !== i))}
                    title={t('titleRemoveExtraField')}
                    aria-label={t('titleRemoveExtraField')}
                    className={`${iconButtonSmall} hover:text-danger`}
                  >
                    <Dismiss20Regular aria-hidden="true" className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
            {extraProps.length < MAX_EXTRA_PROPS && (
              <button
                type="button"
                onClick={() => setExtraProps((prev) => [...prev, { propName: '', defaultValue: null, required: false }])}
                className={`${button} self-start`}
              >
                <Add20Regular aria-hidden="true" className="w-4 h-4" />
                {t('btnAddExtraField')}
              </button>
            )}
          </div>
        )}

        {/* Description */}
        <div className="border-t border-stroke pt-3">
          <label className="flex items-center gap-2 text-sm text-fg1 cursor-pointer">
            <input
              type="checkbox"
              checked={descriptionRequired}
              onChange={(e) => setDescriptionRequired(e.target.checked)}
              className="accent-accent"
            />
            {t('labelDescriptionRequired')}
          </label>
          <p className="text-xs text-fg2 mt-1">
            {descriptionRequired ? t('hintDescriptionRequired') : t('hintDescriptionOptional')}
          </p>
        </div>

        {/* Rounding */}
        <div className="border-t border-stroke pt-3">
          <span className="block text-xs text-fg2 mb-1">{t('labelWorkspaceRounding')}</span>
          <SearchableSelect
            value={String(roundingMinutes)}
            onChange={(v) => setRoundingMinutes(Number(v))}
            options={roundingOptions}
            allowClear={false}
            ariaLabel={t('labelWorkspaceRounding')}
            className="w-full"
          />
          <p className="text-xs text-fg2 mt-1">{t('workspaceRoundingHint')}</p>
        </div>

        {/* Color */}
        <div className="border-t border-stroke pt-3">
          <span className="block text-xs text-fg2 mb-2">{t('labelWorkspaceColor')}</span>
          <WorkspaceColorPicker value={color} onChange={setColor} />
        </div>

        {/* Buttons */}
        {!complete && (
          <p className="text-xs text-fg2">{t('saveIncompleteHint')}</p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={handleSave} disabled={!complete} className={buttonPrimary}>
            {t('btnSave')}
          </button>
          <button type="button" onClick={onClose} className={button}>
            {t('btnCancel')}
          </button>
        </div>
      </div>
    </div>
  );
}

function Field({ label, hint, htmlFor, children }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="block text-xs text-fg2 mb-1">{label}</label>
      {children}
      {hint && <p className="text-xs text-fg2 mt-1">{hint}</p>}
    </div>
  );
}

/** Searchable dropdown over a list of { name } options, with loading and empty states. */
function PropSelect({ label, hint, loading, options, value, onChange }) {
  const empty = !loading && options.length === 0;
  const selectOptions = options.map((o) => ({ value: o.name, label: o.name }));
  return (
    <div>
      <span className="block text-xs text-fg2 mb-1">{label}</span>
      <SearchableSelect
        value={value}
        onChange={onChange}
        options={selectOptions}
        placeholder={loading ? t('loadingProperties') : t('placeholderSelect')}
        disabled={loading || empty}
        loading={loading}
        ariaLabel={label}
        className="w-full"
      />
      {hint && <p className="text-xs text-fg2 mt-1">{hint}</p>}
      {empty && <p className="text-xs text-danger mt-1">{t('noPropertiesOfType')}</p>}
    </div>
  );
}

// Clears selections that don't exist in the freshly loaded schema, and
// auto-selects when a property type has exactly one candidate.
function validateTeSelection(sel, schema) {
  const next = { ...sel };
  const pick = (key, type) => {
    const candidates = propertiesByType(schema, type);
    if (next[key] && !candidates.some((c) => c.name === next[key])) next[key] = '';
    if (!next[key] && candidates.length === 1) next[key] = candidates[0].name;
  };
  pick('timeEntryDateProp', 'date');
  pick('timeEntryStatusProp', 'status');
  const opts = statusOptions(schema, next.timeEntryStatusProp);
  if (next.timeEntryStatusRunning && !opts.some((o) => o.name === next.timeEntryStatusRunning)) {
    next.timeEntryStatusRunning = '';
  }
  if (next.timeEntryStatusDone && !opts.some((o) => o.name === next.timeEntryStatusDone)) {
    next.timeEntryStatusDone = '';
  }
  return next;
}
