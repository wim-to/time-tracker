// The shared look of fields and buttons (Fluent 2, Windows 11): 32px high, 4px corners, the
// colours of index.css. Views combine these instead of repeating utility lists, so every
// screen and dialog uses the same controls.

const fieldBase = 'h-8 min-w-0 bg-control border rounded-md px-2.5 text-sm text-fg1 placeholder:text-fg3 disabled:opacity-50';

/** A text field or native drop-down list. */
export const field = `${fieldBase} border-stroke`;
/** The same field while its value is missing or wrong. */
export const fieldError = `${fieldBase} border-danger`;

const buttonBase = 'h-8 min-w-0 px-4 rounded-md text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50 disabled:pointer-events-none';

/** The standard button. */
export const button = `${buttonBase} bg-control hover:bg-control-hover active:bg-control-pressed border border-stroke text-fg1`;
/** The one main action of a screen or dialog. */
export const buttonPrimary = `${buttonBase} bg-accent hover:bg-accent-hover active:bg-accent-pressed text-on-accent`;
/** A quiet button without a border, for secondary actions such as Cancel beside a waiting state. */
export const buttonSubtle = `${buttonBase} px-3 text-fg1 hover:bg-subtle-hover active:bg-control-pressed`;
/** A quiet button for an action that removes something. */
export const buttonSubtleDanger = `${buttonBase} px-3 text-danger hover:bg-subtle-hover active:bg-control-pressed`;
/** The confirming button of a dialog that removes something. */
export const buttonDanger = `${buttonBase} bg-red-700 hover:bg-red-800 active:bg-red-900 text-white`;

/** A button that is only an icon (give it an aria-label and a title). */
export const iconButton = 'w-8 h-8 shrink-0 rounded-md text-fg2 hover:text-fg1 hover:bg-subtle-hover active:bg-control-pressed inline-flex items-center justify-center transition-colors disabled:opacity-40 disabled:pointer-events-none';
/** The same, smaller, for rows that hold several. */
export const iconButtonSmall = iconButton.replace('w-8 h-8', 'w-7 h-7');

/** A setting card: control surface, 1px stroke, 6px corners, at least 56px high. */
export const card = 'w-full min-h-14 bg-control border border-stroke rounded-card px-3 py-2 flex items-center gap-3 text-left';

/** The dimmed layer behind a dialog, and the dialog itself. */
export const dialogBackdrop = 'fixed inset-0 bg-smoke flex items-center justify-center p-4';
export const dialog = 'bg-dialog border border-surface-stroke rounded-lg shadow-dialog p-4 w-full';
