package to.wim.timetracker.ui.theme

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.ScaffoldDefaults
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import to.wim.timetracker.R

// Design kit for this app: settings in the grouped look (see Tiles.kt). It needs
// R.drawable.ic_arrow_back, R.drawable.ic_expand_more and the strings section_expanded and
// section_collapsed.

/** Readable width of the settings list on wide windows (tablets, landscape, desktop). */
private val SettingsMaxWidth = 640.dp

/**
 * A settings page: a large top app bar with a bold title that collapses on scroll, over one list
 * of [SettingsSection]s in the order the page shows them. The main page ends with a
 * [SettingsFooter]. An app with many settings keeps the main page short: each row there is a
 * [SettingItem] that opens a page of its own.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScaffold(
    title: String,
    backLabel: String,
    onBack: () -> Unit,
    snackbarHost: @Composable () -> Unit = {},
    content: LazyListScope.() -> Unit,
) {
    val scrollBehavior = TopAppBarDefaults.exitUntilCollapsedScrollBehavior()
    Scaffold(
        modifier = Modifier.nestedScroll(scrollBehavior.nestedScrollConnection),
        // Edge-to-edge: the keyboard does not shrink the screen, so the list makes room for it.
        contentWindowInsets = ScaffoldDefaults.contentWindowInsets.union(WindowInsets.ime),
        snackbarHost = snackbarHost,
        topBar = {
            BoldLargeTopAppBar(
                title = title,
                navigationIcon = { BackButton(label = backLabel, onClick = onBack) },
                scrollBehavior = scrollBehavior,
            )
        },
    ) { innerPadding ->
        Box(
            modifier =
                Modifier
                    .fillMaxSize()
                    .padding(innerPadding),
            contentAlignment = Alignment.TopCenter,
        ) {
            LazyColumn(
                modifier =
                    Modifier
                        .widthIn(max = SettingsMaxWidth)
                        .fillMaxSize(),
                contentPadding = PaddingValues(bottom = 24.dp),
                content = content,
            )
        }
    }
}

/**
 * A group of related settings: tiles under an optional section label (Label Large in the primary
 * colour, lined up with the text inside the tiles). Its rows are [SwitchSetting], [SettingItem],
 * [ChoiceSetting], [ExpandableSetting] and [SettingsBlock]; any other row goes in a [Tile] or
 * [TileItem].
 */
@Composable
fun SettingsSection(
    title: String?,
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(modifier.fillMaxWidth()) {
        if (title != null) {
            Text(
                text = title,
                style = MaterialTheme.typography.labelLarge,
                color = MaterialTheme.colorScheme.primary,
                modifier =
                    Modifier
                        .padding(start = SectionLabelInset, end = SectionLabelInset, top = 24.dp, bottom = 8.dp)
                        .semantics { heading() },
            )
        }
        TileGroup(modifier = if (title == null) Modifier.padding(top = 12.dp) else Modifier, content = content)
    }
}

/** A section label starts where the text inside a tile starts: the group's margin plus a tile's padding. */
private val SectionLabelInset = TileDefaults.Margin + 16.dp

/**
 * A tile with content that is not a list row (a text field, a row of buttons, an explanation).
 */
@Composable
fun SettingsBlock(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    Tile {
        Column(
            modifier = modifier.fillMaxWidth().padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            content = content,
        )
    }
}

/**
 * The one switch a page is about (the feature on or off), above the page's other settings: a
 * pill in the primary container colour. At most one per page.
 */
@Composable
fun MainSwitch(
    title: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    summary: String? = null,
    enabled: Boolean = true,
) {
    val colors = MaterialTheme.colorScheme
    Surface(
        modifier = modifier.fillMaxWidth().padding(horizontal = TileDefaults.Margin),
        shape = RoundedCornerShape(36.dp),
        color = if (checked) colors.primaryContainer else colors.surfaceContainerHighest,
        contentColor = if (checked) colors.onPrimaryContainer else colors.onSurface,
    ) {
        Row(
            modifier =
                Modifier
                    .toggleable(value = checked, enabled = enabled, role = Role.Switch, onValueChange = onCheckedChange)
                    .heightIn(min = 72.dp)
                    .padding(start = 24.dp, end = 16.dp, top = 12.dp, bottom = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold))
                if (summary != null) Text(summary, style = MaterialTheme.typography.bodyMedium)
            }
            SettingSwitch(checked = checked, enabled = enabled)
        }
    }
}

/** The switch of a row. The row is the control, so the switch itself takes no clicks; a check mark shows it is on. */
@Composable
fun SettingSwitch(
    checked: Boolean,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    onCheckedChange: ((Boolean) -> Unit)? = null,
) {
    Switch(
        checked = checked,
        onCheckedChange = onCheckedChange,
        modifier = modifier,
        enabled = enabled,
        thumbContent =
            if (checked) {
                { Icon(CheckIcon, contentDescription = null, modifier = Modifier.size(SwitchDefaults.IconSize)) }
            } else {
                null
            },
    )
}

/** A setting with a switch. The whole row is one accessible switch and applies at once. */
@Composable
fun SwitchSetting(
    title: String,
    summary: String?,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    enabled: Boolean = true,
    icon: Painter? = null,
    warning: String? = null,
    onWarningClick: (() -> Unit)? = null,
) {
    Tile {
        Column {
            TileRow(
                title = title,
                summary = summary,
                enabled = enabled,
                leading = icon?.let { { Icon(it, contentDescription = null) } },
                trailing = { SettingSwitch(checked = checked, enabled = enabled) },
                modifier =
                    Modifier.toggleable(
                        value = checked,
                        enabled = enabled,
                        role = Role.Switch,
                        onValueChange = onCheckedChange,
                    ),
            )
            if (warning != null) {
                Text(
                    text = warning,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.error,
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .then(if (onWarningClick != null) Modifier.clickable(role = Role.Button, onClick = onWarningClick) else Modifier)
                            .padding(start = if (icon != null) 56.dp else 16.dp, end = 16.dp, top = 4.dp, bottom = 12.dp),
                )
            }
        }
    }
}

/**
 * A row that opens something: another page, a dialog or another app. [summary] shows the current
 * value or what is behind the row. [trailing] can show an "opens elsewhere" icon.
 */
@Composable
fun SettingItem(
    title: String,
    summary: String?,
    onClick: () -> Unit,
    enabled: Boolean = true,
    icon: Painter? = null,
    trailing: (@Composable () -> Unit)? = null,
) {
    TileItem(
        title = title,
        summary = summary,
        enabled = enabled,
        leading = icon?.let { { Icon(it, contentDescription = null) } },
        trailing = trailing,
        modifier = Modifier.clickable(enabled = enabled, role = Role.Button, onClick = onClick),
    )
}

/**
 * A setting with one value out of four or more: the row shows the current value and opens a
 * dialog to pick another. Two or three options fit in [ChoiceButtons] instead.
 */
@Composable
fun ChoiceSetting(
    title: String,
    options: List<String>,
    selected: Int,
    onSelect: (Int) -> Unit,
    cancelLabel: String,
    enabled: Boolean = true,
    icon: Painter? = null,
) {
    var open by rememberSaveable { mutableStateOf(false) }
    SettingItem(
        title = title,
        summary = options.getOrNull(selected),
        onClick = { open = true },
        enabled = enabled,
        icon = icon,
    )
    if (open) {
        AlertDialog(
            onDismissRequest = { open = false },
            title = { Text(title) },
            text = {
                Column(Modifier.selectableGroup().verticalScroll(rememberScrollState())) {
                    options.forEachIndexed { index, label ->
                        Row(
                            modifier =
                                Modifier
                                    .fillMaxWidth()
                                    .heightIn(min = 56.dp)
                                    .selectable(
                                        selected = index == selected,
                                        role = Role.RadioButton,
                                        onClick = {
                                            open = false
                                            onSelect(index)
                                        },
                                    ),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(16.dp),
                        ) {
                            RadioButton(selected = index == selected, onClick = null)
                            Text(label, style = MaterialTheme.typography.bodyLarge)
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { open = false }) { Text(cancelLabel) } },
        )
    }
}

/** One choice out of two or three, as a row of connected buttons. */
@Composable
fun ChoiceButtons(
    options: List<String>,
    selected: Int,
    onSelect: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    SingleChoiceSegmentedButtonRow(modifier.fillMaxWidth()) {
        options.forEachIndexed { index, label ->
            SegmentedButton(
                selected = index == selected,
                onClick = { onSelect(index) },
                shape = SegmentedButtonDefaults.itemShape(index, options.size),
            ) { Text(label, maxLines = 1) }
        }
    }
}

/**
 * A row that shows or hides more content below it, for longer instructions that most people
 * only read once. Expanded state survives rotation.
 */
@Composable
fun ExpandableSetting(
    key: String,
    title: String,
    summary: String? = null,
    initiallyExpanded: Boolean = false,
    content: @Composable ColumnScope.() -> Unit,
) {
    var expanded by rememberSaveable(key) { mutableStateOf(initiallyExpanded) }
    val chevronRotation by animateFloatAsState(if (expanded) 180f else 0f, label = "chevron")
    val stateText = stringResource(if (expanded) R.string.section_expanded else R.string.section_collapsed)
    Tile {
        Column {
            TileRow(
                title = title,
                summary = summary,
                trailing = {
                    Icon(
                        painter = painterResource(R.drawable.ic_expand_more),
                        contentDescription = null,
                        modifier = Modifier.rotate(chevronRotation),
                    )
                },
                modifier =
                    Modifier
                        .clickable(role = Role.Button, onClick = { expanded = !expanded })
                        .semantics { stateDescription = stateText },
            )
            AnimatedVisibility(
                visible = expanded,
                enter = fadeIn() + expandVertically(),
                exit = fadeOut() + shrinkVertically(),
            ) {
                Column(
                    modifier = Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                    content = content,
                )
            }
        }
    }
}

/**
 * The rows of the Appearance section: the theme as connected buttons
 * (System / Light / Dark) and, on Android 12+, the Dynamic color switch.
 */
@Composable
fun AppearanceSettings(
    themeLabel: String,
    themeOptions: List<String>,
    selectedTheme: Int,
    onThemeSelect: (Int) -> Unit,
    dynamicColorTitle: String,
    dynamicColorSummary: String,
    dynamicColor: Boolean,
    onDynamicColorChange: (Boolean) -> Unit,
    dynamicColorSupported: Boolean,
) {
    SettingsBlock {
        Text(themeLabel, style = MaterialTheme.typography.titleMedium)
        ChoiceButtons(options = themeOptions, selected = selectedTheme, onSelect = onThemeSelect)
    }
    if (dynamicColorSupported) {
        SwitchSetting(
            title = dynamicColorTitle,
            summary = dynamicColorSummary,
            checked = dynamicColor,
            onCheckedChange = onDynamicColorChange,
        )
    }
}

/**
 * Something on a page that needs attention before the settings below work (a permission that is
 * missing, a sign-in that expired): an icon, a title and what to do, in the error container colour.
 */
@Composable
fun SettingsNotice(
    icon: Painter,
    title: String,
    text: String?,
    modifier: Modifier = Modifier,
    onClick: (() -> Unit)? = null,
) {
    Surface(
        modifier = modifier.fillMaxWidth().padding(horizontal = TileDefaults.Margin),
        shape = TileDefaults.GroupShape,
        color = MaterialTheme.colorScheme.errorContainer,
        contentColor = MaterialTheme.colorScheme.onErrorContainer,
    ) {
        Row(
            modifier =
                Modifier
                    .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
                    .heightIn(min = 56.dp)
                    .padding(16.dp),
            horizontalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Icon(icon, contentDescription = null)
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.titleMedium)
                if (text != null) Text(text, style = MaterialTheme.typography.bodyMedium)
            }
        }
    }
}

/** The last item of the main settings page: the app name and version, plus optional links. */
@Composable
fun SettingsFooter(
    text: String,
    content: @Composable ColumnScope.() -> Unit = {},
) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 32.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        content()
        Text(
            text,
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
    }
}

/** The installed version name, for the [SettingsFooter]. */
@Composable
fun rememberAppVersion(): String {
    val context = LocalContext.current
    return remember(context) {
        runCatching { context.packageManager.getPackageInfo(context.packageName, 0).versionName }
            .getOrNull()
            .orEmpty()
    }
}

/** The check mark in the thumb of a switch that is on (Material Symbols "check"). */
private val CheckIcon: ImageVector by lazy {
    ImageVector
        .Builder(name = "Check", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f)
        .addPath(
            pathData = addPathNodes("M9,16.17L4.83,12l-1.42,1.41L9,19 21,7l-1.41,-1.41z"),
            fill = SolidColor(Color.Black),
        ).build()
}
