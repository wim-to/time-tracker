import { useEffect, useRef, useState } from 'react';
import { useStore, fetchExtraFieldDefs, setPendingEditsFlusher, setPendingEditsReader, setPendingEditsSender } from '../store/useStore.js';
import { formatHHMM, formatElapsed, formatDateStr, formatTimeStr, addDays, timeOnDate, nearestTime } from '../lib/format.js';
import { t } from '../lib/i18n.js';
import { buildPropertyValue, emptyValueFor, inputValuesFor } from '../lib/notionValues.js';
import { getWorkspaceAccentColor, getWorkspaceSolidFillColor } from '../lib/color.js';
import { useIsDarkTheme } from '../hooks/useIsDarkTheme.js';
import ExtraFieldInput from '../components/ExtraFieldInput.jsx';
import SearchableSelect from '../components/SearchableSelect.jsx';
import { DESCRIPTION_AUTOSAVE_DELAY_MS, shouldAutoSaveDescription } from '../lib/descriptionAutoSave.js';
import { setupStep } from '../lib/setupStep.js';
import FieldRow from '../components/FieldRow.jsx';
import MessageBar from '../components/MessageBar.jsx';
import { button, buttonDanger, buttonPrimary, buttonSubtle, buttonSubtleDanger, dialog, dialogBackdrop, field, fieldError, iconButton, iconButtonSmall } from '../components/ui.js';
import {
  ArrowClockwise20Regular,
  Add20Regular,
  Settings20Regular,
  Edit20Regular,
  ArrowUp20Regular,
  ArrowDown20Regular,
  Delete20Regular,
  Stop20Regular,
  Open20Regular,
  Dismiss16Regular,
  Play20Regular,
  Play20Filled,
  Stop20Filled,
  Key20Regular,
  Briefcase20Regular,
  ChevronDown16Regular,
  TextDescription20Regular,
  Clock20Regular,
  FlagCheckered20Regular,
} from '@fluentui/react-icons';

export default function Timer() {
  const settingsLoaded = useStore((s) => s.settingsLoaded);
  const signedIn = useStore((s) => !!s.notionAccount);
  const workspaces = useStore((s) => s.workspaces);
  const step = setupStep(settingsLoaded, signedIn, workspaces.length);
  const selectedWorkspaceId = useStore((s) => s.selectedWorkspaceId);
  const selectWorkspace = useStore((s) => s.selectWorkspace);
  const description = useStore((s) => s.description);
  const setDescription = useStore((s) => s.setDescription);
  const extraFieldDefs = useStore((s) => s.extraFieldDefs);
  const extrasLoading = useStore((s) => s.extrasLoading);
  const extrasMissing = useStore((s) => s.extrasMissing);
  const extraValues = useStore((s) => s.extraValues);
  const setExtraValue = useStore((s) => s.setExtraValue);
  const timer = useStore((s) => s.timer);
  const startTimer = useStore((s) => s.startTimer);
  const isStarting = useStore((s) => s.isStarting);
  const setView = useStore((s) => s.setView);
  const runningTimers = useStore((s) => s.runningTimers);
  const runningTimersLoading = useStore((s) => s.runningTimersLoading);
  const loadRunningTimers = useStore((s) => s.loadRunningTimers);
  const loadRunningTimer = useStore((s) => s.loadRunningTimer);
  const stopOtherRunningTimer = useStore((s) => s.stopOtherRunningTimer);
  const recentEntries = useStore((s) => s.recentEntries);
  const recentEntriesLoading = useStore((s) => s.recentEntriesLoading);
  const loadRecentEntries = useStore((s) => s.loadRecentEntries);
  const startFromRecentEntry = useStore((s) => s.startFromRecentEntry);
  const deleteConfirm = useStore((s) => s.deleteConfirm);
  const confirmDelete = useStore((s) => s.confirmDelete);
  const cancelDelete = useStore((s) => s.cancelDelete);
  const deleteEntry = useStore((s) => s.deleteEntry);
  const openNotionPage = useStore((s) => s.openNotionPage);
  const refreshAll = useStore((s) => s.refreshAll);

  const applyPreset = useStore((s) => s.applyPreset);
  const deletedPageInfo = useStore((s) => s.deletedPageInfo);
  const dismissDeletedPage = useStore((s) => s.dismissDeletedPage);

  const showAlreadyRunningWarning = useStore((s) => s.showAlreadyRunningWarning);
  const onConfirmAlreadyRunning = useStore((s) => s.onConfirmAlreadyRunning);
  const onCancelAlreadyRunning = useStore((s) => s.onCancelAlreadyRunning);
  const onPlusButtonClicked = useStore((s) => s.onPlusButtonClicked);
  const savePreset = useStore((s) => s.savePreset);
  const deletePreset = useStore((s) => s.deletePreset);
  const movePresetUp = useStore((s) => s.movePresetUp);
  const movePresetDown = useStore((s) => s.movePresetDown);

  const [showManagePresetsModal, setShowManagePresetsModal] = useState(false);
  // The preset being created or edited: { workspaceId, presetId (none for a new one), name,
  // pageTitle, extraValues }, or null when the editor is closed.
  const [presetDraft, setPresetDraft] = useState(null);
  // A new preset starts from the timer form (its workspace, description and fields), so
  // "save what I'm doing as a preset" stays one step.
  const newPresetDraft = () => ({
    workspaceId: selectedWorkspaceId || workspaces[0]?.id || '',
    presetId: null,
    name: '',
    pageTitle: description,
    extraValues: { ...extraValues },
  });
  // A start time picked for a timer the user forgot to start ("HH:MM"); empty means now.
  // Only the Start button uses it: presets, shortcuts and recent entries always start now.
  const [pickedStart, setPickedStart] = useState('');

  const selectedWorkspace = workspaces.find((w) => w.id === selectedWorkspaceId);
  const isDarkTheme = useIsDarkTheme();

  // Reload running timers and recent entries on every state transition
  const timerRunning = timer.running;
  useEffect(() => {
    // The picked time was for one timer only; the next one starts now again.
    if (timerRunning) setPickedStart('');
    loadRunningTimers();
    loadRecentEntries();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timerRunning]);

  // The bar under every state of the timer: Refresh at the start, the other actions at the end.
  const settingsButton = (
    <div className="h-12 shrink-0 flex items-center justify-between px-3 border-t border-stroke">
      <button onClick={refreshAll} title={t('btnRefreshAll')} aria-label={t('btnRefreshAll')} className={iconButton}>
        <ArrowClockwise20Regular aria-hidden="true" className={`w-5 h-5 ${runningTimersLoading || recentEntriesLoading ? 'animate-spin' : ''}`} />
      </button>
      <div className="flex items-center gap-1">
        {timer.running && (
          <button onClick={onPlusButtonClicked} title={t('titleStartNewTimer')} aria-label={t('titleStartNewTimer')} className={iconButton}>
            <Add20Regular aria-hidden="true" className="w-5 h-5" />
          </button>
        )}
        <button onClick={() => setView('settings')} title={t('titleSettings')} aria-label={t('titleSettings')} className={iconButton}>
          <Settings20Regular aria-hidden="true" className="w-5 h-5" />
        </button>
      </div>
    </div>
  );

  // ---- Running state ----
  let content;
  if (timer.running) {
    content = (
      <RunningView
        workspaceName={selectedWorkspace?.name || '–'}
        workspaceColor={selectedWorkspace?.color?.trim() || null}
        settingsButton={settingsButton}
        runningTimers={runningTimers}
        runningTimersLoading={runningTimersLoading}
        activePageId={timer.notionPageId}
        recentEntries={recentEntries}
        recentEntriesLoading={recentEntriesLoading}
        deleteConfirm={deleteConfirm}
        onLoadRunningTimer={loadRunningTimer}
        onStopOtherRunningTimer={stopOtherRunningTimer}
        onConfirmDelete={confirmDelete}
        onCancelDelete={cancelDelete}
        onDeleteEntry={deleteEntry}
        onOpenUrl={openNotionPage}
        onApplyPreset={applyPreset}
        onStartFromRecentEntry={startFromRecentEntry}
        onManagePresetsClick={() => setShowManagePresetsModal(true)}
        onNewPresetClick={() => setPresetDraft(newPresetDraft())}
      />
    );
  } else if (!settingsLoaded) {
    content = <div className="h-full" />;
  } else if (step) {
    // Until the API key and a workspace are set, the timer can't do anything: the whole
    // view says what to set up instead.
    content = (
      <div className="flex flex-col h-full">
        <SetupNeeded step={step} onOpenSettings={() => setView('settings')} />
        {settingsButton}
      </div>
    );
  } else {
    // ---- Idle state ----
    const canStart = signedIn && !!selectedWorkspaceId && !extrasLoading && !isStarting;
    // Like required extra fields, a required description is enforced when the
    // timer is stopped; starting stays a single click.
    const descriptionRequired = !!selectedWorkspace?.descriptionRequired;
    const descriptionMissing = descriptionRequired && !description.trim();

    content = (
      <div className="flex flex-col h-full">
        <div className="flex-1 flex flex-col px-3 pt-3 pb-3 gap-2 overflow-y-auto">
          <TimerHeroCard
            elapsedText={formatElapsed(0)}
            running={false}
            workspace={
              <WorkspaceField
                workspaces={workspaces}
                selectedId={selectedWorkspaceId}
                onSelect={(v) => selectWorkspace(v || null)}
              />
            }
          >
            <button
              onClick={async () => {
                await startTimer(pickedStart ? timeOnDate(new Date(), pickedStart) : undefined);
              }}
              disabled={!canStart || isStarting}
              className={`${actionButton} ${
                selectedWorkspace?.color
                  ? 'text-white hover:brightness-95 active:brightness-90 disabled:bg-control-disabled disabled:text-fg-disabled'
                  : 'bg-emerald-700 hover:bg-emerald-800 active:bg-emerald-900 text-white disabled:bg-control-disabled disabled:text-fg-disabled'
              }`}
              style={
                selectedWorkspace?.color && canStart && !isStarting
                  ? { backgroundColor: getWorkspaceSolidFillColor(selectedWorkspace.color) }
                  : undefined
              }
            >
              {isStarting ? (
                <span className="animate-spin inline-block w-4 h-4 border-2 border-current border-t-transparent rounded-full" />
              ) : (
                <>
                  <Play20Filled aria-hidden="true" className="w-4 h-4" />
                  {t('btnStart')}
                </>
              )}
            </button>
          </TimerHeroCard>

          <TimerDetailsCard>
            {selectedWorkspaceId && extrasLoading && (
              <div className="text-xs text-fg2">{t('placeholderLoading')}</div>
            )}
            {selectedWorkspaceId && !extrasLoading && extrasMissing > 0 && (
              <MessageBar intent="warning">{t('errorExtrasMissing')}</MessageBar>
            )}
            {selectedWorkspaceId &&
              extraFieldDefs.map((def) => (
                <ExtraFieldInput
                  key={def.name}
                  def={def}
                  value={extraValues[def.name]}
                  error={def.required && buildPropertyValue(def.type, extraValues[def.name]) === null}
                  onChange={(value) => setExtraValue(def.name, value)}
                />
              ))}

            <DescriptionField
              id="idle-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              required={descriptionRequired}
              missing={descriptionMissing}
            />

            <FieldRow icon={Clock20Regular} label={t('labelStartTime')}>
              <TimeInput id="idle-start" value={pickedStart} onChange={setPickedStart} emptyLabel={t('timeNow')} label={t('labelStartTime')} />
            </FieldRow>
          </TimerDetailsCard>

          <PresetChips
            workspaces={workspaces}
            signedIn={signedIn}
            onApplyPreset={applyPreset}
            onManageClick={() => setShowManagePresetsModal(true)}
            onNewClick={() => setPresetDraft(newPresetDraft())}
          />

          <OtherRunningTimers
            timers={runningTimers}
            loading={runningTimersLoading}
            activePageId={null}
            onLoad={loadRunningTimer}
            onStop={stopOtherRunningTimer}
            onDelete={(rt) => confirmDelete(rt, 'running')}
            onOpenUrl={openNotionPage}
          />
          <RecentEntries
            entries={recentEntries}
            loading={recentEntriesLoading}
            workspaces={workspaces}
            onDelete={(entry) => confirmDelete(entry, 'recent')}
            onOpenUrl={openNotionPage}
            onPlay={startFromRecentEntry}
          />
        </div>
        {settingsButton}
        {deleteConfirm && (
          <DeleteConfirmDialog
            title={deleteConfirm.title}
            onConfirm={deleteEntry}
            onCancel={cancelDelete}
          />
        )}
      </div>
    );
  }

  return (
    <>
      {content}

      {deletedPageInfo && (
        <DeletedPageDialog info={deletedPageInfo} onDismiss={dismissDeletedPage} />
      )}
      {showAlreadyRunningWarning && (
        <div className={`${dialogBackdrop} z-50`} role="dialog" aria-modal="true" aria-labelledby="already-running-title">
          <div className={`${dialog} flex flex-col gap-3`}>
            <h2 id="already-running-title" className="text-sm font-semibold text-fg1">{t('warnAlreadyRunningTitle')}</h2>
            <p className="text-xs text-fg2">{t('warnAlreadyRunningBody')}</p>
            {timer.running && (
              <p className="text-xs text-fg2">
                {t('warnAlreadyRunningIn')}{' '}
                <span className="font-semibold text-fg1">{workspaces.find(w => w.id === timer.workspaceId)?.name || 'Notion'}</span>
              </p>
            )}
            <div className="flex flex-col gap-2 mt-1">
              <button type="button" onClick={onConfirmAlreadyRunning} className={`${buttonPrimary} w-full`}>
                {t('btnStopAndStartNew')}
              </button>
              <button type="button" onClick={onCancelAlreadyRunning} className={`${button} w-full`}>
                {t('btnCancel')}
              </button>
            </div>
          </div>
        </div>
      )}

      {showManagePresetsModal && (
        <div className={`${dialogBackdrop} z-50`} role="dialog" aria-modal="true" aria-labelledby="manage-presets-title">
          <div className={`${dialog} flex flex-col gap-3 max-h-[90vh]`}>
            <h2 id="manage-presets-title" className="text-base leading-[22px] font-semibold">{t('presetsManageTitle')}</h2>

            <MessageBar intent="info">{t('tooltipPresetsShortcuts')}</MessageBar>

            <div className="flex-1 overflow-y-auto pr-1 flex flex-col gap-1">
              {(() => {
                const allPresets = workspaces.flatMap((ws) =>
                  (ws.presets || []).map((p, index, arr) => ({ ws, p, index, arr }))
                );
                if (allPresets.length === 0) {
                  return <div className="text-xs text-fg2 py-4 text-center">{t('presetsNoneConfigured')}</div>;
                }
                return allPresets.map(({ ws, p, index, arr }) => (
                  <div key={p.id} className="flex items-center justify-between bg-control border border-stroke rounded-card pl-3 pr-1 py-1.5">
                    <div className="flex flex-col min-w-0 flex-1 pr-2">
                      <span className="text-sm text-fg1 truncate">{p.name}</span>
                      <div className="flex items-center gap-1.5">
                        <WorkspaceDot color={ws.color} isDarkTheme={isDarkTheme} />
                        <span className="text-xs text-fg2 truncate">{ws.name}</span>
                      </div>
                    </div>
                    <div className="flex items-center">
                      <button
                        type="button"
                        onClick={() => movePresetUp(ws.id, p.id)}
                        disabled={index === 0}
                        title={t('titleMoveUp')}
                        aria-label={`${t('titleMoveUp')}: ${p.name}`}
                        className={iconButtonSmall}
                      >
                        <ArrowUp20Regular aria-hidden="true" className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => movePresetDown(ws.id, p.id)}
                        disabled={index === arr.length - 1}
                        title={t('titleMoveDown')}
                        aria-label={`${t('titleMoveDown')}: ${p.name}`}
                        className={iconButtonSmall}
                      >
                        <ArrowDown20Regular aria-hidden="true" className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setPresetDraft({
                          workspaceId: ws.id,
                          presetId: p.id,
                          name: p.name,
                          pageTitle: p.pageTitle || '',
                          extraValues: { ...(p.extraValues || {}) },
                        })}
                        title={t('presetEdit')}
                        aria-label={`${t('presetEdit')}: ${p.name}`}
                        className={iconButtonSmall}
                      >
                        <Edit20Regular aria-hidden="true" className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ));
              })()}
            </div>

            <button
              type="button"
              onClick={() => setPresetDraft(newPresetDraft())}
              disabled={workspaces.length === 0}
              className={`${buttonSubtle} self-start`}
            >
              <Add20Regular aria-hidden="true" className="w-4 h-4" />
              {t('presetNew')}
            </button>

            <button type="button" onClick={() => setShowManagePresetsModal(false)} className={`${button} w-full`}>
              {t('titleDismiss')}
            </button>
          </div>
        </div>
      )}

      {presetDraft && (
        <PresetEditorDialog
          draft={presetDraft}
          workspaces={workspaces}
          onCancel={() => setPresetDraft(null)}
          onSave={async (preset) => {
            await savePreset(preset);
            setPresetDraft(null);
          }}
          onDelete={presetDraft.presetId ? async () => {
            await deletePreset(presetDraft.workspaceId, presetDraft.presetId);
            setPresetDraft(null);
          } : undefined}
        />
      )}
    </>
  );
}

function RunningView({
  workspaceName,
  workspaceColor,
  settingsButton,
  runningTimers,
  runningTimersLoading,
  activePageId,
  recentEntries,
  recentEntriesLoading,
  deleteConfirm,
  onLoadRunningTimer,
  onStopOtherRunningTimer,
  onConfirmDelete,
  onCancelDelete,
  onDeleteEntry,
  onOpenUrl,
  onApplyPreset,
  onStartFromRecentEntry,
  onManagePresetsClick,
  onNewPresetClick,
}) {
  const timer = useStore((s) => s.timer);
  const isStopping = useStore((s) => s.isStopping);
  const description = useStore((s) => s.description);
  const extraFieldDefs = useStore((s) => s.extraFieldDefs);
  const extraValues = useStore((s) => s.extraValues);
  const updateTimerDetails = useStore((s) => s.updateTimerDetails);
  const stopTimer = useStore((s) => s.stopTimer);
  const updateStartTime = useStore((s) => s.updateStartTime);
  const workspaces = useStore((s) => s.workspaces);
  const signedIn = useStore((s) => !!s.notionAccount);
  const isDarkTheme = useIsDarkTheme();
  const accentColor = workspaceColor ? getWorkspaceAccentColor(workspaceColor, isDarkTheme) : null;

  // <input type="time"> only accepts a 24-hour "HH:MM" value; it renders blank
  // for anything else, so the value stays 24-hour whatever the display format
  // is. The browser presents it in the OS's own 12/24-hour convention.
  const [startInput, setStartInput] = useState(() => formatHHMM(new Date(timer.roundedStart)));
  const [endInput, setEndInput] = useState('');
  // What was typed while this timer was starting is shown at once; the store is saving it.
  const typedAtStart = () => {
    const typed = useStore.getState().typedWhileStarting;
    return typed?.pageId === timer.notionPageId ? typed : null;
  };
  const [localDesc, setLocalDesc] = useState(() => typedAtStart()?.description ?? description);
  const [localExtras, setLocalExtras] = useState(() => ({ ...extraValues, ...typedAtStart()?.extraValues }));

  const selectedWorkspaceId = useStore((s) => s.selectedWorkspaceId);

  const [showTimeErrorModal, setShowTimeErrorModal] = useState(false);
  const [pendingEndTime, setPendingEndTime] = useState(null);

  const activeWorkspace = workspaces.find((w) => w.id === selectedWorkspaceId);
  const descriptionMissing = !!activeWorkspace?.descriptionRequired && !localDesc.trim();

  useEffect(() => {
    setStartInput(formatHHMM(new Date(timer.roundedStart)));
  }, [timer.startISO]); // eslint-disable-line react-hooks/exhaustive-deps

  // Extra-field edits are saved after a short pause instead of on every
  // keystroke (same 600 ms debounce as the Android app). While one is pending,
  // a refresh from Notion must not overwrite the draft.
  const pendingExtrasRef = useRef(null);
  const extrasTimeoutRef = useRef(null);
  // The last save sent. Saves go out one at a time, so once it is done all are.
  const lastSaveRef = useRef(null);
  // True while unsaved edits are written just before stopping, so the Stop
  // button shows its spinner right away and can't be clicked twice.
  const [flushingStop, setFlushingStop] = useState(false);
  const flushingRef = useRef(false);
  const localDescRef = useRef(localDesc);
  localDescRef.current = localDesc;
  const localExtrasRef = useRef(localExtras);
  localExtrasRef.current = localExtras;
  const descTimeoutRef = useRef(null);

  const cancelPendingDescription = () => {
    clearTimeout(descTimeoutRef.current);
    descTimeoutRef.current = null;
  };

  const saveDescription = (desc) => {
    cancelPendingDescription();
    saveDetails(desc, cancelPendingExtras());
  };

  // Writes the description and the edited fields. Fields that couldn't be written stay pending,
  // so the next save or Stop tries again and a refresh doesn't show the old value. Fields Notion
  // refuses for good go back to the value they had: kept, they would block every Stop.
  const saveDetails = (desc, edits) => {
    const pageId = timer.notionPageId;
    const save = async () => {
      const saved = await updateTimerDetails(desc, edits || {});
      const state = useStore.getState();
      if (!saved && edits && state.timer.notionPageId === pageId) {
        if (state.detailsRefused) setLocalExtras({ ...state.extraValues, ...pendingExtrasRef.current });
        else pendingExtrasRef.current = { ...edits, ...pendingExtrasRef.current };
      }
      return saved;
    };
    const result = save();
    lastSaveRef.current = result;
    return result;
  };

  // The description is saved by itself a moment after the user stops typing (same rule and
  // delay as the Android app). Stopping writes the draft itself, so no save runs alongside it.
  const scheduleDescriptionSave = (desc) => {
    cancelPendingDescription();
    if (!shouldAutoSaveDescription(desc, description)) return;
    descTimeoutRef.current = setTimeout(() => {
      descTimeoutRef.current = null;
      const state = useStore.getState();
      if (state.isStopping || !shouldAutoSaveDescription(localDescRef.current, state.description)) return;
      saveDescription(localDescRef.current);
    }, DESCRIPTION_AUTOSAVE_DELAY_MS);
  };

  const cancelPendingExtras = () => {
    clearTimeout(extrasTimeoutRef.current);
    extrasTimeoutRef.current = null;
    const pending = pendingExtrasRef.current;
    pendingExtrasRef.current = null;
    return pending;
  };

  const scheduleExtrasSave = (name, value) => {
    clearTimeout(extrasTimeoutRef.current);
    pendingExtrasRef.current = { ...pendingExtrasRef.current, [name]: value };
    extrasTimeoutRef.current = setTimeout(() => {
      const pending = cancelPendingExtras();
      if (pending) saveDetails(localDescRef.current, pending);
    }, 600);
  };

  useEffect(() => {
    // Another timer is shown (the old one's edits were sent when it was picked): start from its values.
    cancelPendingExtras();
    cancelPendingDescription();
    setEndInput('');
    const typed = typedAtStart();
    if (typed) {
      useStore.setState({ typedWhileStarting: null });
      // Until they are saved a refresh must not undo them. Tried again here in case that failed.
      for (const [name, value] of Object.entries(typed.extraValues)) scheduleExtrasSave(name, value);
      setLocalDesc(typed.description);
      setLocalExtras({ ...extraValues, ...typed.extraValues });
      return;
    }
    setLocalDesc(description);
    setLocalExtras({ ...extraValues });
  }, [timer.notionPageId]); // eslint-disable-line react-hooks/exhaustive-deps


  // Extra field values (e.g. connected project) can arrive asynchronously
  // shortly after a running timer is loaded; re-sync the draft once they do.
  useEffect(() => {
    setLocalExtras({ ...extraValues, ...pendingExtrasRef.current });
  }, [extraValues]);

  const commitStart = async () => {
    const current = formatHHMM(new Date(timer.roundedStart));
    if (!startInput) {
      setStartInput(current);
      return;
    }
    // Leaving the field without changing it writes nothing.
    if (startInput === current) return;
    const changed = await updateStartTime(nearestTime(timer.rawStart, startInput));
    // Refused (a time in the future): show the start the entry still has.
    if (!changed) setStartInput(current);
  };

  // Writes unsaved edits (a pending extra field, or a description that is still being typed)
  // before the entry is closed, so they aren't lost. Resolves false when they couldn't be
  // written, or when a save for stopping is already under way: the entry then stays running.
  const flushPendingEdits = async () => {
    if (flushingRef.current) return false;
    cancelPendingDescription();
    flushingRef.current = true;
    setFlushingStop(true);
    try {
      // Clicking Stop blurs the description first; let that save, and a field's own save, land.
      await lastSaveRef.current;
      const pendingExtras = cancelPendingExtras();
      const savedDesc = useStore.getState().description;
      const desc = localDescRef.current;
      if (pendingExtras || desc.trim() !== savedDesc.trim()) {
        // If the edits couldn't be written (a toast says why), the entry stays
        // running: stopping anyway closed it with the old values and the
        // edits were gone. Stop again once they can be saved.
        // An edit Notion will never take must not keep the entry running for good.
        if (!(await saveDetails(desc, pendingExtras))) return useStore.getState().detailsRefused;
      }
      return true;
    } finally {
      flushingRef.current = false;
      setFlushingStop(false);
    }
  };

  // The other ways of stopping (the tray's "Stop timer", "Stop and start new") go through the
  // store, which asks this view to save its unsaved edits first.
  // Switching to another timer: the edits go out for this one, without holding up the switch.
  const sendPendingEdits = () => {
    cancelPendingDescription();
    const pending = cancelPendingExtras();
    const desc = localDescRef.current;
    if (pending || desc.trim() !== useStore.getState().description.trim()) saveDetails(desc, pending);
  };
  const sendPendingEditsRef = useRef(sendPendingEdits);
  sendPendingEditsRef.current = sendPendingEdits;
  // Leaving this view (Settings) doesn't wait for the saving delay: what was typed goes out now.
  // Not when the timer is gone (stopped, or another Notion account signed in).
  const leaveRef = useRef(null);
  leaveRef.current = () => {
    const state = useStore.getState();
    if (state.timer.notionPageId === timer.notionPageId && !state.isStopping) sendPendingEdits();
    cancelPendingDescription();
    cancelPendingExtras();
  };
  useEffect(() => () => leaveRef.current(), []);
  const flushPendingEditsRef = useRef(flushPendingEdits);
  flushPendingEditsRef.current = flushPendingEdits;
  useEffect(() => {
    setPendingEditsFlusher(() => flushPendingEditsRef.current());
    setPendingEditsSender(() => sendPendingEditsRef.current());
    // What is on screen, for the store's required-field check before stopping, and the end time in
    // the End time field: a stop that failed leaves it there, and the next try must still use it.
    setPendingEditsReader(() => ({
      description: localDescRef.current,
      extraValues: localExtrasRef.current,
      end: pickedEndRef.current(),
    }));
    return () => {
      setPendingEditsFlusher(null);
      setPendingEditsSender(null);
      setPendingEditsReader(null);
    };
  }, []);

  // The end time in the End time field, or null while it is empty.
  const pickedEnd = () => (endInput ? timeOnDate(timer.rawStart, endInput) : null);
  const pickedEndRef = useRef(pickedEnd);
  pickedEndRef.current = pickedEnd;

  // Leaving the End time field with a time in it stops the timer, and so does the Stop button.
  const handleStop = () => {
    const end = pickedEnd();
    if (end && end < timer.rawStart) {
      setPendingEndTime(end);
      setShowTimeErrorModal(true);
    } else {
      stopTimer(end);
    }
  };
  const commitEnd = () => {
    if (endInput) handleStop();
  };

  const blurOnEnter = (e) => {
    if (e.key === 'Enter') e.currentTarget.blur();
  };

  const timeInputClass = `${field} w-[124px] shrink-0 tabular-nums`;

  return (
    <div
      className="flex flex-col h-full"
      style={accentColor ? { backgroundColor: accentColor + '33' } : undefined}
    >
      <div className="flex-1 flex flex-col px-3 pt-3 pb-3 gap-2 overflow-y-auto">
        {/* A running timer's workspace can't change, so here it is plain text. */}
        <TimerHeroCard
          elapsedText={formatElapsed(timer.elapsedSeconds)}
          running
          tint={accentColor}
          workspace={<WorkspaceField workspaces={workspaces} selectedId={selectedWorkspaceId} fallbackName={workspaceName} />}
        >
          <button
            onClick={handleStop}
            disabled={isStopping || flushingStop}
            className={`${actionButton} bg-red-600 hover:bg-red-700 active:bg-red-800 text-white disabled:opacity-50`}
          >
            {isStopping || flushingStop ? (
              <span className="animate-spin inline-block w-4 h-4 border-2 border-current border-t-transparent rounded-full" />
            ) : (
              <>
                <Stop20Filled aria-hidden="true" className="w-4 h-4" />
                {t('btnStop')}
              </>
            )}
          </button>
        </TimerHeroCard>

        <TimerDetailsCard>
          {extraFieldDefs.map((def) => (
            <ExtraFieldInput
              key={def.name}
              def={def}
              value={localExtras[def.name]}
              error={def.required && buildPropertyValue(def.type, localExtras[def.name]) === null}
              onChange={(value) => {
                const newExtras = { ...localExtras, [def.name]: value };
                setLocalExtras(newExtras);
                scheduleExtrasSave(def.name, value);
              }}
            />
          ))}

          <DescriptionField
            id="running-description"
            value={localDesc}
            onChange={(e) => {
              setLocalDesc(e.target.value);
              scheduleDescriptionSave(e.target.value);
            }}
            onBlur={() => {
              cancelPendingDescription();
              // Leaving the field saves right away, an emptied description too.
              if (localDesc.trim() === useStore.getState().description.trim()) return;
              saveDescription(localDesc);
            }}
            onKeyDown={blurOnEnter}
            required={!!activeWorkspace?.descriptionRequired}
            missing={descriptionMissing}
          />

          <FieldRow icon={Clock20Regular} label={t('labelStartTime')}>
            <input
              id="running-start"
              type="time"
              aria-label={t('labelStartTime')}
              value={startInput}
              onChange={(e) => setStartInput(e.target.value)}
              onBlur={commitStart}
              onKeyDown={blurOnEnter}
              className={timeInputClass}
            />
          </FieldRow>
          <FieldRow icon={FlagCheckered20Regular} label={t('labelEndTime')}>
            <div className="flex items-center gap-2">
              <input
                id="running-end"
                type="time"
                aria-label={t('labelEndTime')}
                aria-describedby="running-end-hint"
                value={endInput}
                onChange={(e) => setEndInput(e.target.value)}
                onBlur={commitEnd}
                onKeyDown={blurOnEnter}
                className={timeInputClass}
              />
              <p id="running-end-hint" className="flex-1 min-w-0 text-xs leading-4 text-fg2">{t('hintManualEnd')}</p>
            </div>
          </FieldRow>
        </TimerDetailsCard>

        <PresetChips
          workspaces={workspaces}
          signedIn={signedIn}
          onApplyPreset={onApplyPreset}
          onManageClick={onManagePresetsClick}
          onNewClick={onNewPresetClick}
        />

        <OtherRunningTimers
          timers={runningTimers}
          loading={runningTimersLoading}
          activePageId={activePageId}
          onLoad={onLoadRunningTimer}
          onStop={onStopOtherRunningTimer}
          onDelete={(rt) => onConfirmDelete(rt, rt.pageId === activePageId ? 'active' : 'running')}
          onOpenUrl={onOpenUrl}
        />
        <RecentEntries
          entries={recentEntries}
          loading={recentEntriesLoading}
          workspaces={workspaces}
          onDelete={(entry) => onConfirmDelete(entry, 'recent')}
          onOpenUrl={onOpenUrl}
          onPlay={onStartFromRecentEntry}
        />
      </div>
      {settingsButton}
      {deleteConfirm && (
        <DeleteConfirmDialog
          title={deleteConfirm.title}
          onConfirm={onDeleteEntry}
          onCancel={onCancelDelete}
        />
      )}
      {showTimeErrorModal && (
        <div className={`${dialogBackdrop} z-50`} role="dialog" aria-modal="true" aria-labelledby="time-error-title">
          <div className={`${dialog} max-w-xs flex flex-col gap-3`}>
            <h2 id="time-error-title" className="text-sm font-semibold text-fg1">{t('dialogTimeErrorTitle')}</h2>
            <p className="text-xs text-fg2">{t('dialogTimeErrorBody')}</p>
            <div className="flex gap-2 mt-1">
              <button
                type="button"
                onClick={() => {
                  setShowTimeErrorModal(false);
                  const nextDayDate = addDays(pendingEndTime, 1);
                  // The End time field is emptied once the entry has its end, not before: a refused
                  // or failed stop leaves the time there.
                  stopTimer(nextDayDate);
                  setPendingEndTime(null);
                }}
                className={`${buttonPrimary} flex-1`}
              >
                {t('btnNextDay')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowTimeErrorModal(false);
                  setEndInput('');
                  setPendingEndTime(null);
                }}
                className={`${button} flex-1`}
              >
                {t('btnEdit')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Start and Stop: the one coloured button of the timer card.
const actionButton = 'grow h-9 min-w-[96px] px-5 rounded-md text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors';

/** A workspace's 8px colour dot; a neutral one without a colour, so rows stay aligned. */
function WorkspaceDot({ color, isDarkTheme }) {
  const hex = color?.trim();
  return (
    <span
      aria-hidden="true"
      className={`w-2 h-2 rounded-full shrink-0 ${hex ? '' : 'bg-stroke-strong'}`}
      style={hex ? { backgroundColor: getWorkspaceAccentColor(hex, isDarkTheme) } : undefined}
    />
  );
}

/**
 * The workspace, as the first field of the timer card: a briefcase icon and, with `onSelect`
 * (idle), a drop-down list of the workspaces, each with its colour dot. While a timer runs it
 * is plain text, since a running timer's workspace can't change.
 */
function WorkspaceField({ workspaces, selectedId, onSelect, fallbackName }) {
  const isDarkTheme = useIsDarkTheme();
  const selected = workspaces.find((w) => w.id === selectedId);
  const value = (ws) => (
    <span className="flex-1 min-w-0 flex items-center gap-2">
      <WorkspaceDot color={ws?.color} isDarkTheme={isDarkTheme} />
      <span className={`min-w-0 truncate ${ws || fallbackName ? 'text-fg1' : 'text-fg3'}`}>
        {ws?.name || fallbackName || t('placeholderSelectWorkspace')}
      </span>
    </span>
  );

  return (
    <FieldRow icon={Briefcase20Regular} label={t('labelWorkspace')}>
      {onSelect ? (
        <SearchableSelect
          value={selectedId || ''}
          onChange={onSelect}
          options={workspaces.map((w) => ({ value: w.id, label: w.name }))}
          allowClear={false}
          disabled={workspaces.length === 0}
          ariaLabel={t('labelWorkspace')}
          className="w-full"
          renderValue={() => (
            <>
              {value(selected)}
              <ChevronDown16Regular aria-hidden="true" className="w-4 h-4 shrink-0 text-fg2" />
            </>
          )}
          renderPrefix={(o) => <WorkspaceDot color={workspaces.find((w) => w.id === o.value)?.color} isDarkTheme={isDarkTheme} />}
        />
      ) : (
        <div className="h-8 flex items-center text-sm font-semibold">{value(selected)}</div>
      )}
    </FieldRow>
  );
}

/**
 * The timer itself, on a card: the workspace on top, then the elapsed time large (Fluent
 * Title Large) with Start or Stop beside it as the card's own action. Idle the time is in a
 * quiet colour; running, the card takes a tint of the workspace colour. In a language where
 * the button doesn't fit beside the time, it moves to its own line and fills it.
 */
function TimerHeroCard({ elapsedText, running, tint, workspace, children }) {
  return (
    <div
      className="w-full shrink-0 rounded-lg border border-stroke bg-layer p-3 flex flex-col gap-2.5"
      style={tint ? { backgroundColor: tint + '26' } : undefined}
    >
      {workspace}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div
          role="timer"
          className={`grow-[999] text-[40px] leading-[48px] font-semibold tabular-nums tracking-[-0.5px] ${running ? 'text-fg1' : 'text-fg2'}`}
          style={{ fontFamily: "'Segoe UI Variable Display', 'Segoe UI', system-ui, sans-serif" }}
        >
          {elapsedText}
        </div>
        {children}
      </div>
    </div>
  );
}

/** Every other field of the timer in one card, set apart from the timer above and the lists below. */
function TimerDetailsCard({ children }) {
  return (
    <section className="w-full shrink-0 rounded-lg border border-stroke bg-layer p-3 flex flex-col gap-2">
      {children}
    </section>
  );
}

/** The description: an icon instead of a label; a required one says so in its placeholder. */
function DescriptionField({ required, missing, ...input }) {
  const label = required ? `${t('labelDescription')} *` : t('labelDescription');
  return (
    <FieldRow icon={TextDescription20Regular} label={label} error={missing}>
      <input
        type="text"
        aria-label={t('labelDescription')}
        aria-required={required || undefined}
        aria-invalid={missing || undefined}
        placeholder={required ? label : t('placeholderDescription')}
        className={`${missing ? fieldError : field} w-full`}
        {...input}
      />
    </FieldRow>
  );
}

/**
 * A time ("HH:MM") that may be left empty. Empty, it reads `emptyLabel` ("Now") until it gets
 * focus, since a native time input can only show "--:--"; set, a button clears it again.
 */
function TimeInput({ id, value, onChange, emptyLabel, label }) {
  const [focused, setFocused] = useState(false);
  return (
    <div className="relative w-[148px]">
      <input
        id={id}
        type={focused || value ? 'time' : 'text'}
        value={value}
        aria-label={label}
        placeholder={emptyLabel}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        className={`${field} w-full pr-8 tabular-nums`}
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          title={t('btnClear')}
          aria-label={t('btnClear')}
          className="absolute right-1 top-1/2 -translate-y-1/2 w-6 h-6 rounded text-fg2 hover:text-fg1 hover:bg-subtle-hover flex items-center justify-center"
        >
          <Dismiss16Regular aria-hidden="true" className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}

/**
 * Creates or edits a preset: its workspace (new presets only), name, the description it starts
 * with and its extra field values. The workspace's fields are loaded from Notion when it opens
 * and whenever another workspace is picked.
 */
function PresetEditorDialog({ draft, workspaces, onCancel, onSave, onDelete }) {
  const isDarkTheme = useIsDarkTheme();
  const [workspaceId, setWorkspaceId] = useState(draft.workspaceId);
  const [name, setName] = useState(draft.name);
  const [pageTitle, setPageTitle] = useState(draft.pageTitle);
  const [values, setValues] = useState(draft.extraValues);
  const [defs, setDefs] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const workspace = workspaces.find((w) => w.id === workspaceId);

  useEffect(() => {
    let cancelled = false;
    setDefs([]);
    setLoadFailed(false);
    setLoading(!!workspace?.extraProps?.length);
    fetchExtraFieldDefs(workspace)
      .then(({ defs: loaded, optionsError }) => {
        if (cancelled) return;
        if (optionsError) throw optionsError;
        setDefs(loaded);
        // Presets made on Android store every value as text; bring them into the shape
        // these inputs read, so a multi-select or checkbox shows what the preset holds.
        setValues((current) => inputValuesFor(loaded, current));
      })
      .catch(() => { if (!cancelled) setLoadFailed(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [workspaceId]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={`${dialogBackdrop} z-50`} role="dialog" aria-modal="true" aria-labelledby="preset-editor-title">
      <div className={`${dialog} flex flex-col gap-3 max-h-[90vh]`}>
        <h2 id="preset-editor-title" className="text-base leading-[22px] font-semibold">{t(draft.presetId ? 'presetEdit' : 'presetNew')}</h2>
        <div className="flex-1 overflow-y-auto pr-1 flex flex-col gap-3 min-h-0">
          {/* The name stands on its own: it is the preset (what its chip shows) and always
              needed, so it carries no "required" mark. */}
          <div>
            <label htmlFor="preset-name" className="block text-xs text-fg2 mb-1">{t('labelPresetName')}</label>
            <input
              id="preset-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('presetNamePlaceholder')}
              autoFocus
              className={`${field} w-full`}
            />
          </div>

          {/* What the preset fills in when it starts a timer, in a card like the timer's own
              details: the workspace, the extra fields and the description. */}
          <section className="rounded-lg border border-stroke bg-layer p-3 flex flex-col gap-2">
            <FieldRow icon={Briefcase20Regular} label={t('labelWorkspace')}>
              {draft.presetId ? (
                <div className="h-8 flex items-center gap-2 text-sm text-fg1">
                  <WorkspaceDot color={workspace?.color} isDarkTheme={isDarkTheme} />
                  <span className="truncate">{workspace?.name}</span>
                </div>
              ) : (
                <SearchableSelect
                  value={workspaceId}
                  onChange={(v) => { if (v) { setWorkspaceId(v); setValues({}); } }}
                  options={workspaces.map((w) => ({ value: w.id, label: w.name }))}
                  allowClear={false}
                  ariaLabel={t('labelWorkspace')}
                  className="w-full"
                  renderPrefix={(o) => <WorkspaceDot color={workspaces.find((w) => w.id === o.value)?.color} isDarkTheme={isDarkTheme} />}
                />
              )}
            </FieldRow>
            {loading && <div className="text-xs text-fg2">{t('placeholderLoading')}</div>}
            {loadFailed && <MessageBar intent="error">{t('errorLoadingExtras')}</MessageBar>}
            {defs.map((def) => (
              <ExtraFieldInput
                key={def.name}
                def={def}
                value={values[def.name] ?? emptyValueFor(def.type)}
                onChange={(value) => setValues((current) => ({ ...current, [def.name]: value }))}
              />
            ))}
            <DescriptionField id="preset-title" value={pageTitle} onChange={(e) => setPageTitle(e.target.value)} />
            {/* Required fields are marked but not enforced here: they only have to be filled in
                before a timer stops. */}
            {defs.some((def) => def.required) && (
              <p className="text-xs text-fg2">{t('hintPresetRequired')}</p>
            )}
          </section>

          {/* Removing lives here, with the preset it removes, rather than in the list. */}
          {onDelete && (
            <button type="button" onClick={() => setConfirmRemove(true)} className={`${buttonSubtleDanger} self-start`}>
              <Delete20Regular aria-hidden="true" className="w-4 h-4" />
              {t('titleRemovePreset')}
            </button>
          )}
        </div>
        <div className="flex gap-2 mt-1">
          <button
            type="button"
            onClick={async () => {
              setSaving(true);
              await onSave({ workspaceId, presetId: draft.presetId, name, pageTitle, extraValues: values });
            }}
            disabled={!name.trim() || !workspaceId || saving}
            className={`${buttonPrimary} flex-1`}
          >
            {t('btnSave')}
          </button>
          <button type="button" onClick={onCancel} className={`${button} flex-1`}>
            {t('btnCancel')}
          </button>
        </div>
      </div>

      {confirmRemove && (
        <ConfirmDialog
          title={t('confirmRemovePresetTitle')}
          subject={draft.name}
          confirmLabel={t('btnRemove')}
          onConfirm={onDelete}
          onCancel={() => setConfirmRemove(false)}
        />
      )}
    </div>
  );
}

/** A small dialog that asks before something is removed: Cancel, and the removing action in red. */
function ConfirmDialog({ title, subject, confirmLabel, onConfirm, onCancel }) {
  return (
    <div className={`${dialogBackdrop} z-[60]`} role="dialog" aria-modal="true" aria-labelledby="confirm-dialog-title">
      <div className={`${dialog} max-w-xs`}>
        <h2 id="confirm-dialog-title" className="text-sm font-semibold text-fg1 mb-1">{title}</h2>
        <p className="text-xs text-fg2 mb-4 truncate">&ldquo;{subject}&rdquo;</p>
        <div className="flex gap-2 justify-end">
          <button type="button" onClick={onCancel} className={buttonSubtle}>
            {t('btnCancel')}
          </button>
          <button type="button" onClick={onConfirm} className={buttonDanger}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function DeletedPageDialog({ info, onDismiss }) {
  return (
    <div className={`${dialogBackdrop} z-50`} role="dialog" aria-modal="true" aria-labelledby="deleted-page-title">
      <div className={`${dialog} max-w-xs`}>
        <h2 id="deleted-page-title" className="text-sm font-semibold text-fg1 mb-2">{t('deletedPageTitle')}</h2>
        <p className="text-xs text-fg2 mb-2">{t('deletedPageBody')}</p>
        {info.title && (
          <p className="text-xs text-fg2 bg-control rounded-md px-2 py-1 mb-2 truncate">
            &ldquo;{info.title}&rdquo;
          </p>
        )}
        <p className="text-xs text-fg2 mb-4">{t('deletedPageHint')}</p>
        <div className="flex justify-end">
          <button type="button" onClick={onDismiss} className={button}>
            {t('deletedPageConfirm')}
          </button>
        </div>
      </div>
    </div>
  );
}

/** A list section of the timer: a heading, then its rows in one card with thin lines between them. */
function ListSection({ heading, children }) {
  return (
    <section className="w-full shrink-0 mt-2">
      <h2 className="text-sm leading-5 font-semibold text-fg1 mb-1.5 px-1">{heading}</h2>
      {children}
    </section>
  );
}

const listCard = 'rounded-lg border border-stroke bg-layer divide-y divide-stroke overflow-hidden';
const listRow = 'flex items-center gap-2.5 min-h-11 pl-3 pr-1 py-1.5';

function RunningTimerItem({ rt, color, isActive, onLoad, onStop, onDelete, onOpenUrl }) {
  const showNotionLink = useStore((s) => s.showNotionLink);
  const showArchiveAction = useStore((s) => s.showArchiveAction);
  const isDarkTheme = useIsDarkTheme();
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const startMs = new Date(rt.startISO).getTime();
    const updateElapsed = () => {
      setElapsed(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    };
    updateElapsed();
    const interval = setInterval(updateElapsed, 1000);
    return () => clearInterval(interval);
  }, [rt.startISO]);

  return (
    <div
      onClick={isActive ? undefined : () => onLoad(rt)}
      className={`${listRow} transition-colors ${isActive ? 'bg-subtle-hover' : 'hover:bg-subtle-hover cursor-pointer'}`}
    >
      <WorkspaceDot color={color} isDarkTheme={isDarkTheme} />
      <div className="flex-1 min-w-0">
        <div className="text-sm truncate text-fg1">{rt.title}</div>
        <div className="flex items-center gap-2 text-xs leading-4 text-fg2">
          <span className="tabular-nums text-success font-semibold shrink-0">{formatElapsed(elapsed)}</span>
          <span className="truncate">{rt.workspaceName}</span>
        </div>
      </div>
      <div className="flex items-center shrink-0">
        {showNotionLink && rt.url && (
          <button
            onClick={(e) => { e.stopPropagation(); onOpenUrl(rt.url); }}
            title={t('titleOpenInNotion')}
            aria-label={`${t('titleOpenInNotion')}: ${rt.title}`}
            className={iconButtonSmall}
          >
            <Open20Regular aria-hidden="true" className="w-4 h-4" />
          </button>
        )}
        {showArchiveAction && (
          <button
            onClick={(e) => { e.stopPropagation(); onDelete(rt); }}
            title={t('titleDeleteEntry')}
            aria-label={`${t('titleDeleteEntry')}: ${rt.title}`}
            className={`${iconButtonSmall} hover:text-danger`}
          >
            <Delete20Regular aria-hidden="true" className="w-4 h-4" />
          </button>
        )}
        {!isActive && (
          <button
            onClick={(e) => { e.stopPropagation(); onStop(rt); }}
            title={t('titleStopRunningTimer')}
            aria-label={`${t('titleStopRunningTimer')}: ${rt.title}`}
            className={`${iconButtonSmall} hover:text-danger`}
          >
            <Stop20Regular aria-hidden="true" className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );
}

/** Quick-start preset chips, shown when signed in and a workspace exists, in both the idle
 *  form and the running view: 4px-corner buttons with the workspace's colour dot. Clicking one
 *  while a timer is already running goes through `applyPreset`'s "already running" confirmation. */
function PresetChips({ workspaces, signedIn, onApplyPreset, onManageClick, onNewClick }) {
  const isDarkTheme = useIsDarkTheme();
  // Hidden (not just disabled) while signed out, same as on Android.
  if (!signedIn || workspaces.length === 0) return null;
  const chip = 'h-8 min-w-0 max-w-full px-3 rounded-md border text-sm text-fg1 inline-flex items-center gap-2 transition-colors';
  // Before the first preset, one quiet chip creates it.
  if (!workspaces.some((w) => (w.presets?.length ?? 0) > 0)) {
    return (
      <div className="w-full shrink-0 flex">
        <button onClick={onNewClick} className={`${chip} border-dashed border-stroke-strong text-fg2 hover:text-fg1 hover:bg-subtle-hover`}>
          <Add20Regular aria-hidden="true" className="w-4 h-4 shrink-0" />
          {t('presetNew')}
        </button>
      </div>
    );
  }
  const anyColour = workspaces.some((w) => w.color?.trim());
  return (
    <div className="w-full shrink-0 flex flex-wrap items-center gap-1.5">
      {workspaces.flatMap((w) =>
        (w.presets || []).map((preset) => (
          // The label only truncates once the chip would overflow the row,
          // instead of being cut off at a fixed width.
          <button
            key={`${w.id}:${preset.id}`}
            onClick={() => onApplyPreset(w.id, preset)}
            title={`${preset.name} (${w.name})`}
            className={`${chip} border-stroke bg-control hover:bg-control-hover active:bg-control-pressed`}
          >
            {anyColour && <WorkspaceDot color={w.color} isDarkTheme={isDarkTheme} />}
            <span className="min-w-0 truncate">{preset.name}</span>
          </button>
        ))
      )}
      <button onClick={onManageClick} title={t('presetsManageTitle')} aria-label={t('presetsManageTitle')} className={iconButton}>
        <Edit20Regular aria-hidden="true" className="w-4 h-4" />
      </button>
    </div>
  );
}

function OtherRunningTimers({ timers, activePageId, onLoad, onStop, onDelete, onOpenUrl }) {
  const workspaces = useStore((s) => s.workspaces);
  if (!timers.length) return null;
  return (
    <ListSection heading={t('runningTimersHeading')}>
      <div className={listCard}>
        {timers.map((rt) => (
          <RunningTimerItem
            key={rt.pageId}
            rt={rt}
            color={workspaces.find((w) => w.id === rt.workspaceId)?.color}
            isActive={rt.pageId === activePageId}
            onLoad={onLoad}
            onStop={onStop}
            onDelete={onDelete}
            onOpenUrl={onOpenUrl}
          />
        ))}
      </div>
    </ListSection>
  );
}

function formatRecentRange(startISO, endISO) {
  if (!startISO) return '';
  const { dateFormat, timeFormat } = useStore.getState();
  const dateStr = formatDateStr(startISO, dateFormat);
  const startStr = formatTimeStr(startISO, timeFormat);
  if (endISO) {
    const start = new Date(startISO);
    const end = new Date(endISO);
    const isSameDay = start.getFullYear() === end.getFullYear() &&
                      start.getMonth() === end.getMonth() &&
                      start.getDate() === end.getDate();
    const endStr = formatTimeStr(endISO, timeFormat);
    if (isSameDay) {
      return `${dateStr} ${startStr} → ${endStr}`;
    } else {
      const endDateStr = formatDateStr(endISO, dateFormat);
      return `${dateStr} ${startStr} → ${endDateStr} ${endStr}`;
    }
  }
  return `${dateStr} ${startStr} → …`;
}

function RecentEntries({ entries, workspaces, onDelete, onOpenUrl, onPlay }) {
  const showNotionLink = useStore((s) => s.showNotionLink);
  const showArchiveAction = useStore((s) => s.showArchiveAction);
  const isDarkTheme = useIsDarkTheme();
  const failed = useStore((s) => s.recentEntriesFailed);
  const retry = useStore((s) => s.loadRecentEntries);
  if (!entries.length && failed) {
    return (
      <ListSection heading={t('recentEntriesHeading')}>
        <MessageBar intent="warning" action={{ label: t('btnRetry'), onClick: retry }}>
          {t('recentEntriesFailed')}
        </MessageBar>
      </ListSection>
    );
  }
  if (!entries.length) return null;
  return (
    <ListSection heading={t('recentEntriesHeading')}>
      <div className={listCard}>
        {entries.map((entry) => (
          <div key={entry.pageId} className={listRow}>
            <WorkspaceDot color={workspaces?.find((w) => w.id === entry.workspaceId)?.color} isDarkTheme={isDarkTheme} />
            <div className="flex-1 min-w-0">
              <div className="text-sm truncate text-fg1">{entry.title}</div>
              <div className="text-xs leading-4 text-fg2 truncate">{entry.workspaceName}</div>
              <div className="text-xs leading-4 text-fg2 tabular-nums truncate">{formatRecentRange(entry.startISO, entry.endISO)}</div>
            </div>
            <div className="flex items-center shrink-0">
              {onPlay && (
                <button
                  onClick={() => onPlay(entry)}
                  title={t('titleStartFromEntry')}
                  aria-label={`${t('titleStartFromEntry')}: ${entry.title}`}
                  className={`${iconButtonSmall} hover:text-success`}
                >
                  <Play20Regular aria-hidden="true" className="w-4 h-4" />
                </button>
              )}
              {showNotionLink && entry.url && (
                <button
                  onClick={() => onOpenUrl(entry.url)}
                  title={t('titleOpenInNotion')}
                  aria-label={`${t('titleOpenInNotion')}: ${entry.title}`}
                  className={iconButtonSmall}
                >
                  <Open20Regular aria-hidden="true" className="w-4 h-4" />
                </button>
              )}
              {showArchiveAction && (
                <button
                  onClick={() => onDelete(entry)}
                  title={t('titleDeleteEntry')}
                  aria-label={`${t('titleDeleteEntry')}: ${entry.title}`}
                  className={`${iconButtonSmall} hover:text-danger`}
                >
                  <Delete20Regular aria-hidden="true" className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </ListSection>
  );
}

function DeleteConfirmDialog({ title, onConfirm, onCancel }) {
  return (
    <ConfirmDialog
      title={t('confirmDeleteTitle')}
      subject={title}
      confirmLabel={t('confirmDeleteConfirm')}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

/**
 * The view shown instead of the timer while `step` ('signIn' or 'workspace') is not set up:
 * a 56px tinted circle with an icon, one title, one sentence and one primary button.
 */
function SetupNeeded({ step, onOpenSettings }) {
  const Icon = step === 'signIn' ? Key20Regular : Briefcase20Regular;
  const title = step === 'signIn' ? t('setupConnectTitle') : t('setupWorkspaceTitle');
  const body = step === 'signIn' ? t('setupConnectBody') : t('setupWorkspaceBody');
  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-2 px-8 py-6 overflow-y-auto text-center">
      <div className="w-14 h-14 mb-2 rounded-full bg-accent/15 flex items-center justify-center text-accent">
        <Icon aria-hidden="true" className="w-7 h-7" />
      </div>
      <h2 className="text-base leading-[22px] font-semibold text-fg1">{title}</h2>
      <p className="text-sm text-fg2 max-w-xs">{body}</p>
      <button type="button" onClick={onOpenSettings} className={`${buttonPrimary} mt-2`}>
        {t('setupOpenSettings')}
      </button>
    </div>
  );
}
