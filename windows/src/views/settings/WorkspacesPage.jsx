import { useState } from 'react';
import { Add20Regular, ArrowDown20Regular, ArrowUp20Regular, Delete20Regular, Edit20Regular } from '@fluentui/react-icons';
import { useStore } from '../../store/useStore.js';
import { t } from '../../lib/i18n.js';
import { getWorkspaceAccentColor } from '../../lib/color.js';
import { useIsDarkTheme } from '../../hooks/useIsDarkTheme.js';
import MessageBar from '../../components/MessageBar.jsx';
import { button, buttonDanger, buttonSubtle, card, dialog, dialogBackdrop, iconButtonSmall } from '../../components/ui.js';
import { Caption } from './SettingsPage.jsx';
import WorkspaceModal from './WorkspaceModal.jsx';

/** The workspaces: their order, editing, removing and adding one. */
export default function WorkspacesPage() {
  const signedIn = useStore((s) => !!s.notionAccount);
  const workspaces = useStore((s) => s.workspaces);
  const timerRunning = useStore((s) => s.timer.running);
  const moveWorkspace = useStore((s) => s.moveWorkspace);
  const deleteWorkspace = useStore((s) => s.deleteWorkspace);
  const isDarkTheme = useIsDarkTheme();
  const [showAdd, setShowAdd] = useState(false);
  const [editing, setEditing] = useState(null);
  const [confirmingRemove, setConfirmingRemove] = useState(null);

  return (
    <>
      {!signedIn && <MessageBar intent="info" className="mb-1">{t('warnNotSignedIn')}</MessageBar>}
      {workspaces.length === 0 && <Caption className="py-1">{t('noWorkspacesYet')}</Caption>}
      {workspaces.map((w, i) => {
        const hex = w.color?.trim();
        return (
          <div key={w.id} className={`${card} gap-2 pr-2`}>
            <span
              aria-hidden="true"
              className={`w-2 h-2 rounded-full shrink-0 ${hex ? '' : 'bg-stroke-strong'}`}
              style={hex ? { backgroundColor: getWorkspaceAccentColor(hex, isDarkTheme) } : undefined}
            />
            <span className="flex-1 min-w-0 truncate text-sm" title={w.name}>{w.name}</span>
            <span className="flex items-center shrink-0">
              <button
                type="button"
                onClick={() => moveWorkspace(w.id, 'up')}
                disabled={i === 0}
                title={t('titleMoveUp')}
                aria-label={`${t('titleMoveUp')}: ${w.name}`}
                className={iconButtonSmall}
              >
                <ArrowUp20Regular aria-hidden="true" className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => moveWorkspace(w.id, 'down')}
                disabled={i === workspaces.length - 1}
                title={t('titleMoveDown')}
                aria-label={`${t('titleMoveDown')}: ${w.name}`}
                className={iconButtonSmall}
              >
                <ArrowDown20Regular aria-hidden="true" className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setEditing(w)}
                title={t('modalTitleEditWorkspace')}
                aria-label={`${t('modalTitleEditWorkspace')}: ${w.name}`}
                className={iconButtonSmall}
              >
                <Edit20Regular aria-hidden="true" className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setConfirmingRemove(w)}
                disabled={timerRunning}
                title={timerRunning ? t('titleDeleteWorkspaceDisabled') : t('titleDeleteWorkspace')}
                aria-label={`${t('titleDeleteWorkspace')}: ${w.name}`}
                className={`${iconButtonSmall} hover:text-danger`}
              >
                <Delete20Regular aria-hidden="true" className="w-4 h-4" />
              </button>
            </span>
          </div>
        );
      })}
      <button
        type="button"
        onClick={() => setShowAdd(true)}
        disabled={!signedIn}
        title={!signedIn ? t('warnNotSignedIn') : undefined}
        className={`${button} self-start mt-2`}
      >
        <Add20Regular aria-hidden="true" className="w-4 h-4" />
        {t('btnAddWorkspace')}
      </button>
      {timerRunning && workspaces.length > 0 && <Caption className="mt-1">{t('titleDeleteWorkspaceDisabled')}</Caption>}

      {showAdd && <WorkspaceModal onClose={() => setShowAdd(false)} />}
      {editing && <WorkspaceModal workspace={editing} onClose={() => setEditing(null)} />}
      {confirmingRemove && (
        <div className={`${dialogBackdrop} z-[60]`} role="dialog" aria-modal="true" aria-labelledby="remove-workspace-title">
          <div className={`${dialog} max-w-xs`}>
            <h2 id="remove-workspace-title" className="text-sm font-semibold text-fg1 mb-1">{t('confirmRemoveWorkspaceTitle')}</h2>
            <p className="text-xs text-fg2 mb-1 truncate">&ldquo;{confirmingRemove.name}&rdquo;</p>
            <p className="text-xs text-fg2 mb-4">{t('confirmRemoveWorkspaceBody')}</p>
            <div className="flex gap-2 justify-end">
              <button type="button" onClick={() => setConfirmingRemove(null)} className={buttonSubtle}>
                {t('btnCancel')}
              </button>
              <button
                type="button"
                onClick={() => {
                  deleteWorkspace(confirmingRemove.id);
                  setConfirmingRemove(null);
                }}
                className={buttonDanger}
              >
                {t('btnRemove')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
