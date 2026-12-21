package to.wim.timetracker.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.*
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import to.wim.timetracker.R
import to.wim.timetracker.data.models.ThemeMode
import to.wim.timetracker.data.models.Workspace
import androidx.activity.compose.BackHandler
import to.wim.timetracker.ui.SettingsPage
import to.wim.timetracker.ui.SettingsSummary
import to.wim.timetracker.ui.components.readableError
import to.wim.timetracker.ui.components.WorkspaceModal
import to.wim.timetracker.ui.theme.ChoiceButtons
import to.wim.timetracker.ui.theme.ChoiceSetting
import to.wim.timetracker.ui.theme.MainSwitch
import to.wim.timetracker.ui.theme.SettingItem
import to.wim.timetracker.ui.theme.Tile
import to.wim.timetracker.ui.theme.TileDefaults
import to.wim.timetracker.ui.theme.TileItem
import to.wim.timetracker.ui.theme.TileRow
import to.wim.timetracker.ui.theme.DragHandle
import to.wim.timetracker.ui.theme.ReorderableColumn
import to.wim.timetracker.ui.theme.AppearanceSettings
import to.wim.timetracker.ui.theme.SettingsBlock
import to.wim.timetracker.ui.theme.SettingsInfo
import to.wim.timetracker.ui.theme.SettingsSection
import to.wim.timetracker.ui.theme.SettingsFooter
import to.wim.timetracker.ui.theme.SettingsScaffold
import to.wim.timetracker.ui.theme.SwitchSetting
import to.wim.timetracker.ui.theme.rememberAppVersion
import to.wim.timetracker.ui.theme.dynamicColorSupported
import to.wim.timetracker.viewmodel.SettingsViewModel

/**
 * Settings: a short list of pages ([page] is null), or one of those pages with the settings of
 * that subject. Messages and the workspace form work the same on each of them.
 */
@Composable
fun SettingsScreen(
    // The page to show, or null for the list of pages.
    page: SettingsPage?,
    onOpenPage: (SettingsPage) -> Unit,
    uiState: SettingsViewModel.UiState,
    editState: SettingsViewModel.WorkspaceEditState?,
    isEditValid: Boolean,
    onBack: () -> Unit,
    onSignIn: () -> Unit,
    onSignOut: () -> Unit,
    onMoveWorkspace: (from: Int, to: Int) -> Unit,
    onEditWorkspace: (Workspace) -> Unit,
    onDeleteWorkspace: (String) -> Unit,
    onAddWorkspace: () -> Unit,
    onCloseEdit: () -> Unit,
    onSaveWorkspace: () -> Unit,
    onWorkspaceNameChange: (String) -> Unit,
    onTimeEntriesDbChange: (String) -> Unit,
    onRefreshDatabases: () -> Unit,
    onDatePropChange: (String) -> Unit,
    onStatusPropChange: (String) -> Unit,
    onStatusRunningChange: (String) -> Unit,
    onStatusDoneChange: (String) -> Unit,
    onRoundingChange: (Int) -> Unit,
    onDescriptionRequiredChange: (Boolean) -> Unit = {},
    onColorChange: (String) -> Unit = {},
    onAddExtraProp: () -> Unit,
    onRemoveExtraProp: (Int) -> Unit,
    onExtraPropNameChange: (Int, String) -> Unit,
    onExtraPropRequiredChange: (Int, Boolean) -> Unit,
    onExtraPropDefaultChange: (Int, String?) -> Unit,
    onThemeModeChange: (ThemeMode) -> Unit,
    onDynamicColorChange: (Boolean) -> Unit,
    onSnackbarDismiss: () -> Unit,
    onLocaleChange: (String) -> Unit = {},
    onDateFormatChange: (String) -> Unit = {},
    onTimeFormatChange: (String) -> Unit = {},
    onShowNotionLinkChange: (Boolean) -> Unit = {},
    onShowArchiveActionChange: (Boolean) -> Unit = {},
    onSyncEnabledChange: (Boolean) -> Unit = {},
    onDeleteSyncedSettings: () -> Unit = {},
) {
    BackHandler(onBack = onBack)
    val snackbarHostState = remember { SnackbarHostState() }
    val resources = LocalResources.current
    val focusManager = LocalFocusManager.current
    val keyboardController = LocalSoftwareKeyboardController.current

    LaunchedEffect(uiState.snackbarMessage) {
        uiState.snackbarMessage?.let { msg ->
            val text = when {
                msg.startsWith("signed_in:") ->
                    resources.getString(R.string.toast_signed_in, msg.substringAfter(":").ifBlank { "Notion" })
                msg == "signed_out" -> resources.getString(R.string.toast_signed_out)
                msg == "sync_deleted" -> resources.getString(R.string.toast_sync_deleted)
                msg == "sign_in_expired" -> resources.getString(R.string.toast_sign_in_expired)
                msg == "sign_in_failed:account_unknown" -> resources.getString(R.string.toast_sign_in_account_unknown)
                msg.startsWith("sign_in_failed:") ->
                    resources.getString(R.string.toast_sign_in_failed) + ": " + resources.readableError(msg.substringAfter(":"))
                msg.startsWith("workspace_added:") -> resources.getString(R.string.toast_workspace_added, msg.substringAfter(":"))
                msg.startsWith("workspace_saved:") -> resources.getString(R.string.toast_workspace_saved, msg.substringAfter(":"))
                else -> resources.readableError(msg)
            }
            // Dismiss the keyboard so the snackbar isn't hidden behind it.
            keyboardController?.hide()
            focusManager.clearFocus()
            snackbarHostState.showSnackbar(text)
            onSnackbarDismiss()
        }
    }

    if (editState != null) {
        WorkspaceModal(
            state = editState,
            allWorkspaces = uiState.workspaces,
            onDismiss = onCloseEdit,
            onSave = onSaveWorkspace,
            onNameChange = onWorkspaceNameChange,
            onTimeEntriesDbChange = onTimeEntriesDbChange,
            onRefreshDatabases = onRefreshDatabases,
            onDatePropChange = onDatePropChange,
            onStatusPropChange = onStatusPropChange,
            onStatusRunningChange = onStatusRunningChange,
            onStatusDoneChange = onStatusDoneChange,
            onRoundingChange = onRoundingChange,
            onDescriptionRequiredChange = onDescriptionRequiredChange,
            onColorChange = onColorChange,
            onAddExtraProp = onAddExtraProp,
            onRemoveExtraProp = onRemoveExtraProp,
            onExtraPropNameChange = onExtraPropNameChange,
            onExtraPropRequiredChange = onExtraPropRequiredChange,
            onExtraPropDefaultChange = onExtraPropDefaultChange,
            isValid = isEditValid,
            onRemove = {
                onDeleteWorkspace(editState.workspaceId)
                onCloseEdit()
            },
            removeEnabled = !uiState.timerRunning
        )
        return
    }

    var confirmDeleteSync by rememberSaveable { mutableStateOf(false) }
    if (confirmDeleteSync) {
        AlertDialog(
            onDismissRequest = { confirmDeleteSync = false },
            text = { Text(stringResource(R.string.confirm_delete_sync)) },
            confirmButton = {
                TextButton(onClick = {
                    confirmDeleteSync = false
                    onDeleteSyncedSettings()
                }) { Text(stringResource(R.string.btn_delete_sync), color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = {
                TextButton(onClick = { confirmDeleteSync = false }) { Text(stringResource(R.string.btn_cancel)) }
            }
        )
    }

    SettingsScaffold(
        title = stringResource(page?.titleRes() ?: R.string.settings_title),
        backLabel = stringResource(R.string.btn_back),
        onBack = onBack,
        snackbarHost = { SnackbarHost(snackbarHostState) }
    ) {
        when (page) {
            null -> {
                // Signing in and what follows the account, then what the timer works with, then the app itself.
                item(key = "connection") {
                    SettingsSection(title = null) {
                        PageRow(
                            page = SettingsPage.Notion,
                            summary = uiState.account?.let {
                                stringResource(R.string.signed_in_to, it.workspaceName.ifBlank { "Notion" })
                            },
                            onOpenPage = onOpenPage
                        )
                        PageRow(
                            page = SettingsPage.Sync,
                            summary = stringResource(
                                if (SettingsSummary.syncOn(uiState.account != null, uiState.syncEnabled)) R.string.state_on
                                else R.string.state_off
                            ),
                            onOpenPage = onOpenPage
                        )
                    }
                }
                item(key = "timer") {
                    SettingsSection(title = null) {
                        PageRow(
                            page = SettingsPage.Workspaces,
                            summary = uiState.workspaces.size.takeIf { it > 0 }?.let {
                                pluralStringResource(R.plurals.workspaces_count, it, it)
                            },
                            onOpenPage = onOpenPage
                        )
                        PageRow(
                            page = SettingsPage.NotionActions,
                            summary = stringResource(
                                R.string.actions_shown,
                                SettingsSummary.actionsShown(uiState.showNotionLink, uiState.showArchiveAction),
                                SettingsSummary.ACTIONS_TOTAL
                            ),
                            onOpenPage = onOpenPage
                        )
                    }
                }
                item(key = "app") {
                    SettingsSection(title = null) {
                        PageRow(
                            page = SettingsPage.Appearance,
                            summary = stringResource(
                                when (uiState.themeMode) {
                                    ThemeMode.AUTO -> R.string.theme_auto
                                    ThemeMode.LIGHT -> R.string.theme_light
                                    ThemeMode.DARK -> R.string.theme_dark
                                }
                            ),
                            onOpenPage = onOpenPage
                        )
                        PageRow(
                            page = SettingsPage.Language,
                            summary = stringResource(languageNameRes(SettingsSummary.languageCode(uiState.locale))),
                            onOpenPage = onOpenPage
                        )
                    }
                }
                item(key = "footer") {
                    SettingsFooter("${stringResource(R.string.app_name)} ${rememberAppVersion()}")
                }
            }

            SettingsPage.Notion -> item(key = page.name) {
                NotionPage(uiState = uiState, onSignIn = onSignIn, onSignOut = onSignOut)
            }

            SettingsPage.Sync -> item(key = page.name) {
                SyncPage(
                    uiState = uiState,
                    onSyncEnabledChange = onSyncEnabledChange,
                    onDeleteSyncedSettings = { confirmDeleteSync = true }
                )
            }

            SettingsPage.Workspaces -> item(key = page.name) {
                WorkspacesPage(
                    workspaces = uiState.workspaces,
                    onMoveWorkspace = onMoveWorkspace,
                    onEditWorkspace = onEditWorkspace,
                    onAddWorkspace = onAddWorkspace
                )
            }

            SettingsPage.NotionActions -> item(key = page.name) {
                SettingsSection(title = null) {
                    SwitchSetting(
                        title = stringResource(R.string.label_show_notion_link),
                        summary = null,
                        checked = uiState.showNotionLink,
                        onCheckedChange = onShowNotionLinkChange
                    )
                    SwitchSetting(
                        title = stringResource(R.string.label_show_archive_action),
                        summary = null,
                        checked = uiState.showArchiveAction,
                        onCheckedChange = onShowArchiveActionChange
                    )
                }
            }

            SettingsPage.Appearance -> item(key = page.name) {
                val themeOptions = listOf(
                    ThemeMode.AUTO to stringResource(R.string.theme_auto),
                    ThemeMode.LIGHT to stringResource(R.string.theme_light),
                    ThemeMode.DARK to stringResource(R.string.theme_dark),
                )
                SettingsSection(title = null) {
                    AppearanceSettings(
                        themeLabel = stringResource(R.string.label_theme_mode),
                        themeOptions = themeOptions.map { it.second },
                        selectedTheme = themeOptions.indexOfFirst { it.first == uiState.themeMode },
                        onThemeSelect = { onThemeModeChange(themeOptions[it].first) },
                        dynamicColorTitle = stringResource(R.string.label_dynamic_color),
                        dynamicColorSummary = stringResource(R.string.dynamic_color_hint),
                        dynamicColor = uiState.dynamicColor,
                        onDynamicColorChange = onDynamicColorChange,
                        dynamicColorSupported = dynamicColorSupported
                    )
                }
            }

            SettingsPage.Language -> item(key = page.name) {
                LanguagePage(
                    uiState = uiState,
                    onLocaleChange = onLocaleChange,
                    onDateFormatChange = onDateFormatChange,
                    onTimeFormatChange = onTimeFormatChange
                )
            }
        }
    }
}

private fun languageNameRes(code: String): Int =
    when (code) {
        "en" -> R.string.language_en
        "nl" -> R.string.language_nl
        "fr" -> R.string.language_fr
        "de" -> R.string.language_de
        "es" -> R.string.language_es
        "it" -> R.string.language_it
        else -> R.string.language_system
    }

private fun SettingsPage.titleRes(): Int =
    when (this) {
        SettingsPage.Notion -> R.string.label_notion_account
        SettingsPage.Sync -> R.string.label_sync
        SettingsPage.Workspaces -> R.string.label_workspaces
        SettingsPage.NotionActions -> R.string.label_notion_actions
        SettingsPage.Appearance -> R.string.label_theme
        SettingsPage.Language -> R.string.label_language
    }

private fun SettingsPage.icon(): ImageVector =
    when (this) {
        SettingsPage.Notion -> Icons.Rounded.AccountCircle
        SettingsPage.Sync -> Icons.Rounded.Sync
        SettingsPage.Workspaces -> Icons.Rounded.Workspaces
        SettingsPage.NotionActions -> Icons.Rounded.Checklist
        SettingsPage.Appearance -> Icons.Rounded.Palette
        SettingsPage.Language -> Icons.Rounded.Language
    }

/** A row of the list of pages. */
@Composable
private fun PageRow(
    page: SettingsPage,
    summary: String? = null,
    onOpenPage: (SettingsPage) -> Unit
) {
    SettingItem(
        title = stringResource(page.titleRes()),
        summary = summary,
        icon = rememberVectorPainter(page.icon()),
        onClick = { onOpenPage(page) }
    )
}

@Composable
private fun NotionPage(
    uiState: SettingsViewModel.UiState,
    onSignIn: () -> Unit,
    onSignOut: () -> Unit
) {
    SettingsSection(title = null) {
        val account = uiState.account
        if (account != null) {
            TileItem(
                title = stringResource(R.string.signed_in_to, account.workspaceName.ifBlank { "Notion" }),
                leading = {
                    Icon(Icons.Rounded.CheckCircle, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                },
                trailing = {
                    TextButton(onClick = onSignOut) { Text(stringResource(R.string.btn_sign_out)) }
                }
            )
            SettingsBlock {
                // Notion's own page is where the shared pages are chosen, so this signs in again.
                // The hint above its button, like the sign-in hint when signed out.
                Text(
                    stringResource(R.string.choose_pages_hint),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                OutlinedButton(onClick = onSignIn, modifier = Modifier.fillMaxWidth()) {
                    Text(stringResource(R.string.btn_choose_pages))
                }
            }
        } else SettingsBlock {
            Text(
                stringResource(R.string.sign_in_hint),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            Button(onClick = onSignIn, modifier = Modifier.fillMaxWidth()) {
                Text(stringResource(R.string.btn_sign_in))
            }
        }
    }
}

@Composable
private fun SyncPage(
    uiState: SettingsViewModel.UiState,
    onSyncEnabledChange: (Boolean) -> Unit,
    onDeleteSyncedSettings: () -> Unit
) {
    Column {
        // The page is about this one switch, so it is the page's stand-out element.
        MainSwitch(
            title = stringResource(R.string.label_sync_enabled),
            checked = uiState.syncEnabled,
            onCheckedChange = { if (uiState.account != null) onSyncEnabledChange(it) },
            modifier = Modifier.padding(top = 12.dp)
        )
        val syncError = uiState.syncError?.takeIf { uiState.account != null && uiState.syncEnabled }
        if (uiState.account != null || syncError != null) SettingsSection(title = null) {
            if (syncError != null) {
                SettingsBlock {
                    Text(
                        LocalResources.current.readableError(syncError),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.error
                    )
                }
            }
            if (uiState.account != null) {
                TileItem(
                    title = stringResource(R.string.btn_delete_sync),
                    leading = {
                        Icon(Icons.Rounded.DeleteOutline, contentDescription = null, tint = MaterialTheme.colorScheme.error)
                    },
                    modifier = Modifier.clickable(role = Role.Button, onClick = onDeleteSyncedSettings)
                )
            }
        }
        SettingsInfo(stringResource(R.string.sync_hint))
    }
}

@Composable
private fun WorkspacesPage(
    workspaces: List<Workspace>,
    onMoveWorkspace: (from: Int, to: Int) -> Unit,
    onEditWorkspace: (Workspace) -> Unit,
    onAddWorkspace: () -> Unit
) {
    SettingsSection(title = null) {
        if (workspaces.isEmpty()) {
            SettingsBlock {
                Text(
                    stringResource(R.string.no_workspaces_yet),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        } else {
            ReorderableColumn(
                items = workspaces,
                key = { it.id },
                onMove = onMoveWorkspace
            ) { workspace ->
                // The rows are one child of the group, so they keep the gap between tiles themselves.
                Tile(Modifier.padding(top = if (workspace == workspaces.first()) 0.dp else TileDefaults.Gap)) {
                    WorkspaceRow(
                        workspace = workspace,
                        onEdit = { onEditWorkspace(workspace) },
                        handle = { DragHandle(handleModifier) }
                    )
                }
            }
        }
        SettingItem(
            title = stringResource(R.string.btn_add_workspace),
            summary = null,
            icon = rememberVectorPainter(Icons.Rounded.Add),
            onClick = onAddWorkspace
        )
    }
}

@Composable
private fun LanguagePage(
    uiState: SettingsViewModel.UiState,
    onLocaleChange: (String) -> Unit,
    onDateFormatChange: (String) -> Unit,
    onTimeFormatChange: (String) -> Unit
) {
    val languages = SettingsSummary.languageCodes.map { it to stringResource(languageNameRes(it)) }
    val localeLanguage = SettingsSummary.languageCode(uiState.locale)
    val dateFormats = listOf("DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD")
    val timeFormats = listOf("24h", "12h")

    SettingsSection(title = null) {
        ChoiceSetting(
            title = stringResource(R.string.label_language),
            options = languages.map { it.second },
            selected = languages.indexOfFirst { it.first == localeLanguage }.coerceAtLeast(0),
            onSelect = { onLocaleChange(languages[it].first) },
            cancelLabel = stringResource(R.string.btn_cancel)
        )
        // Three date formats are too wide for connected buttons on a phone, so they open a list.
        ChoiceSetting(
            title = stringResource(R.string.label_date_format),
            options = dateFormats,
            selected = dateFormats.indexOf(uiState.dateFormat).coerceAtLeast(0),
            onSelect = { onDateFormatChange(dateFormats[it]) },
            cancelLabel = stringResource(R.string.btn_cancel)
        )
        SettingsBlock {
            Text(stringResource(R.string.label_time_format), style = MaterialTheme.typography.titleMedium)
            ChoiceButtons(
                options = timeFormats,
                selected = timeFormats.indexOf(uiState.timeFormat).coerceAtLeast(0),
                onSelect = { onTimeFormatChange(timeFormats[it]) }
            )
        }
    }
}

@Composable
private fun WorkspaceRow(
    workspace: Workspace,
    onEdit: () -> Unit,
    handle: @Composable () -> Unit
) {
    TileRow(
        title = workspace.name,
        summary = if (workspace.roundingMinutes > 0) {
            stringResource(R.string.workspace_rounding_summary, workspace.roundingMinutes)
        } else null,
        trailing = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onEdit) {
                    Icon(Icons.Rounded.Edit, contentDescription = stringResource(R.string.modal_title_edit_workspace))
                }
                handle()
            }
        },
        modifier = Modifier.clickable(role = Role.Button, onClick = onEdit)
    )
}
