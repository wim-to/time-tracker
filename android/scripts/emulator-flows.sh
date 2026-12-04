#!/bin/bash
# The emulator tests (docs/testing.md, "Emulator tests"): installs the debug APK on a running
# emulator and walks through the app the way a person does, keeping a screenshot of every step and
# a video. Run from the android/ folder (the Gradle project) with one emulator attached:
#
#   bash scripts/emulator-flows.sh [path/to/app-debug.apk] [out-dir]
#
# Results land in out-dir (default emulator-out): results.tsv, README.md, shots/*.png and *.xml
# (the screen as uiautomator sees it), video/*.mp4 and logcat.txt. Exits 1 when a check failed or
# the app crashed.
#
# The helpers at the top work for every app. The part under "App flows" is this app's own: add a
# flow for every fix a person can see.

set -u
APK=${1:-$(ls app/build/outputs/apk/debug/*.apk | head -1)}
OUT=${2:-emulator-out}
# The debug build's package: appId in app/build.gradle.kts plus ".debug".
PKG="$(sed -n 's/^val appId = "\(.*\)"$/\1/p' app/build.gradle.kts).debug"
UI="python3 scripts/emulator_ui.py"

mkdir -p "$OUT/shots" "$OUT/video"
: > "$OUT/results.tsv"
FLOW=start

log() { echo "[$(date +%H:%M:%S)] $*"; }

# result STATUS STEP DETAIL [SCREENSHOT]
result() {
  printf '%s\t%s\t%s\t%s\t%s\n' "$1" "$FLOW" "$2" "$3" "${4:-}" >> "$OUT/results.tsv"
  log "$1 [$FLOW] $2: $3"
}

dump() {
  # --windows also reads pop-ups such as an open drop-down menu, which live in a window of their own.
  adb shell uiautomator dump --windows /sdcard/ui.xml > /dev/null 2>&1
  adb pull /sdcard/ui.xml "$OUT/ui.xml" > /dev/null 2>&1
}

# shot NAME: the screen and what uiautomator sees, as shots/NAME.png and shots/NAME.xml.
shot() {
  adb exec-out screencap -p > "$OUT/shots/$1.png"
  dump
  cp "$OUT/ui.xml" "$OUT/shots/$1.xml"
}

# tap LABEL [--contains]: taps the item with this text or description; false when it isn't there.
tap() {
  # Tries for up to 5 s: a menu or dialog that was just opened may still be animating in.
  local at start=$SECONDS
  until dump; at=$($UI find "$OUT/ui.xml" "$@"); do
    [ $((SECONDS - start)) -ge 5 ] && return 1
    sleep 0.5
  done
  adb shell input tap $at
  sleep 1.5
}

# check_tap STEP LABEL [--contains]
check_tap() {
  local step=$1; shift
  if tap "$@"; then
    shot "$FLOW-$step"
    result OK "$step" "tapped $1" "$FLOW-$step.png"
  else
    shot "$FLOW-$step-missing"
    result FAIL "$step" "not on screen: $1" "$FLOW-$step-missing.png"
  fi
}

# check_text STEP TEXT [SECONDS]: the text is on screen, within SECONDS (default 5); says how long it took.
check_text() {
  local start=$SECONDS limit=${3:-5}
  while :; do
    dump
    if $UI find "$OUT/ui.xml" "$2" --contains > /dev/null; then
      shot "$FLOW-$1"
      result OK "$1" "shows $2 after $((SECONDS - start)) s" "$FLOW-$1.png"
      return
    fi
    [ $((SECONDS - start)) -ge "$limit" ] && break
    sleep 0.5
  done
  shot "$FLOW-$1"
  result FAIL "$1" "doesn't show $2 within $limit s" "$FLOW-$1.png"
}

# pref FILE KEY: a string the app keeps in files/datastore/FILE (a Preferences DataStore).
pref() {
  adb exec-out run-as "$PKG" cat "files/datastore/$1" > "$OUT/prefs.pb" 2> /dev/null
  $UI pref "$OUT/prefs.pb" "$2"
}

back() { adb shell input keyevent KEYCODE_BACK; sleep 1.2; }

# start_app: (re)starts the app from scratch, as tapping its icon after it was closed.
start_app() {
  adb shell am force-stop "$PKG"
  adb shell am start -W -n "$ACT" > /dev/null
  sleep 3
}

# rotate 0|1: portrait (0) or landscape (1).
rotate() {
  adb shell settings put system accelerometer_rotation 0
  adb shell settings put system user_rotation "$1"
  sleep 3
}

rec_start() {
  adb shell screenrecord --bit-rate 6000000 --time-limit 170 "/sdcard/$1.mp4" &
  REC_PID=$!
  sleep 1
}

rec_stop() {
  adb shell pkill -INT screenrecord
  wait "$REC_PID" 2> /dev/null
  sleep 2
  adb pull "/sdcard/$1.mp4" "$OUT/video/" > /dev/null 2>&1
}

log "Installing $APK ($PKG)"
adb shell settings put global hide_error_dialogs 1
adb shell settings put global anr_show_background 0
adb shell settings put system screen_off_timeout 1800000
adb shell svc power stayon true
# A fixed clock in the status bar, so screenshots only differ where the app does.
adb shell settings put global sysui_demo_allowed 1
adb shell am broadcast -a com.android.systemui.demo -e command enter > /dev/null
adb shell am broadcast -a com.android.systemui.demo -e command clock -e hhmm 0930 > /dev/null
adb install -r -g "$APK" || { result FAIL install "adb install failed"; exit 1; }
ACT=$(adb shell cmd package resolve-activity --brief "$PKG" | tail -1 | tr -d '\r')
adb logcat -c

# ================================================================== App flows
# Time Tracker's own checks, for a person who is not signed in to Notion: the emulator has no
# Notion account and the app may not reach the internet from the test, so everything that needs
# a sign-in (the timer, recent entries, presets, saving a workspace) is not covered here, see
# docs/testing.md. What is covered: the setup screen, Settings, the workspace form, theme,
# the app's own language setting, rotation and the largest text.

# scroll_to STEP LABEL [--contains|--last]: swipes the list up until LABEL is on screen (at most 8
# times), and says so. The list is lazy: what is out of view isn't in the screen dump at all.
scroll_to() {
  local step=$1 label=$2 i at
  shift 2
  for i in 1 2 3 4 5 6 7 8; do
    dump
    if at=$($UI find "$OUT/ui.xml" "$label" "$@"); then
      # Only the part of the screen between the top bar and the navigation bar counts as in view.
      if [ "${at#* }" -gt 350 ] && [ "${at#* }" -lt 1800 ]; then
        shot "$FLOW-$step"
        result OK "$step" "scrolled to $label after $((i - 1)) swipes" "$FLOW-$step.png"
        return
      fi
    fi
    adb shell input swipe 540 1900 540 900 400
    sleep 1
  done
  shot "$FLOW-$step-missing"
  result FAIL "$step" "never scrolled to $label" "$FLOW-$step-missing.png"
}

# ------------------------------------------------------------------ start
# Not signed in: the timer screen says what to set up first.
FLOW=start
start_app
adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS > /dev/null
check_text opens "Connect to Notion" 30
check_text explains "Sign in with Notion in Settings to start tracking time."
check_text has-settings-button "Open settings"

# ------------------------------------------------------------------ settings
# Settings is a short list; each row opens a page of its own.
FLOW=settings
rec_start settings
check_tap open "Open settings"
check_text list-of-pages "Workspaces" 10
check_tap notion-page "Notion"
check_text sign-in-hint "Sign in and choose the Notion pages" 10
# Turning the phone keeps the page.
rotate 1
check_text landscape-keeps-page "Sign in and choose the Notion pages"
rotate 0
check_text portrait-keeps-page "Sign in and choose the Notion pages"
back
check_tap sync-page "Sync"
check_text sync-switch "Sync settings between my devices"
back
check_tap workspaces-page "Workspaces"
check_text no-workspaces "No workspaces yet." 10
# The workspace form opens, takes a name, and asks before throwing it away.
check_tap add-workspace "Add workspace"
check_text form "Time Entries database" 10
check_tap name-field "My workspace" --contains
adb shell input text Tester
sleep 1
check_text typed-name "Tester"
check_tap close-form "Cancel"
check_text asks-to-save "Unsaved changes" 10
check_tap discard "Discard"
check_text back-on-workspaces "No workspaces yet."
back
check_text back-on-list "Appearance"
rec_stop settings

# ------------------------------------------------------------------ theme
# The app's own theme choice (Settings > Appearance), then back to following the phone.
FLOW=theme
check_tap appearance-page "Appearance"
check_tap dark "Dark"
check_text still-on-page "Dynamic color"
check_tap system "System"
back
back
check_text back-on-setup "Connect to Notion"
# The phone's own dark mode, while the app follows the phone.
adb shell cmd uimode night yes
sleep 3
check_text phone-dark "Connect to Notion" 10
adb shell cmd uimode night no
sleep 2

# ------------------------------------------------------------------ Dutch
# The app's own language setting (Settings > Language): the whole app switches at once, and
# switching back works too.
FLOW=dutch
check_tap open "Open settings"
check_tap language-page "Language"
# The Language row shows the current choice and opens the list of languages.
check_tap open-list "System"
check_tap pick-dutch "Nederlands"
check_text page-in-dutch "Datumnotatie" 10
check_tap back "Terug"
check_tap back-again "Terug"
check_text setup-in-dutch "Verbind met Notion" 10
check_text setup-button-in-dutch "Naar instellingen"
check_tap open "Naar instellingen"
check_tap language-page "Taal"
check_tap open-list "Nederlands"
check_tap pick-english "English"
check_text page-in-english "Date format" 10
check_tap back "Back"
check_tap back-again "Back"
check_text setup-in-english "Connect to Notion" 10

# ------------------------------------------------------------------ largest text
# Nothing may fall off the screen with the biggest font size: the way into Settings stays
# reachable and Settings still opens.
FLOW=large-text
adb shell settings put system font_scale 2.0
start_app
check_text opens "Connect to Notion" 20
check_tap open "Open settings"
check_text settings "Workspaces" 10
check_tap back "Back"
check_text back-on-setup "Connect to Notion"
adb shell settings put system font_scale 1.0

# ================================================================== End of the app flows

# ------------------------------------------------------------------ crashes
FLOW=health
adb logcat -d > "$OUT/logcat.txt"
if grep -E "FATAL EXCEPTION|ANR in $PKG" "$OUT/logcat.txt" > "$OUT/crashes.txt"; then
  result FAIL crashes "the app crashed or froze: see crashes.txt"
else
  result OK crashes "no crash or freeze in logcat"
fi
if adb shell pidof "$PKG" > /dev/null; then
  result OK running "the app still runs"
else
  result FAIL running "the app is gone"
fi

$UI report "$OUT/results.tsv" > "$OUT/README.md"
rm -f "$OUT/ui.xml" "$OUT/prefs.pb"
if grep -q "^FAIL" "$OUT/results.tsv"; then
  log "Some checks failed"
  exit 1
fi
log "All checks passed"
