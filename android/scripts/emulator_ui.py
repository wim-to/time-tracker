"""Reads the screen and the app's state for the emulator tests (scripts/emulator-flows.sh).

Commands (each prints its answer on one line, or nothing and exit code 1 when not found):
  find UI.XML LABEL [--contains] [--last]
                                   centre "x y" of the visible node whose text or description is LABEL
                                   (the first one on screen, or with --last the last one)
  texts UI.XML                     every text and description on screen, one per line
  pref PREFS.PB KEY                a string value from a Preferences DataStore file
  report RESULTS.TSV               the results as a Markdown table (README of the results branch)

UI.XML is `uiautomator dump`; PREFS.PB is a file from the app's files/datastore/ folder.
Standard library only: it runs on the GitHub Actions runner next to the emulator.
"""

import re
import sys
import xml.etree.ElementTree as ET

BOUNDS = re.compile(r"\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]")


def nodes(xml_text):
    """Every node with its text, description, bounds (x1, y1, x2, y2) and whether it is clickable."""
    root = ET.fromstring(xml_text)
    out = []
    for n in root.iter("node"):
        m = BOUNDS.match(n.get("bounds", ""))
        if not m:
            continue
        x1, y1, x2, y2 = (int(v) for v in m.groups())
        out.append({
            "text": n.get("text", ""),
            "desc": n.get("content-desc", ""),
            "bounds": (x1, y1, x2, y2),
            "clickable": n.get("clickable") == "true",
        })
    return out


def find(xml_text, label, contains=False, last=False):
    """The centre of the first visible node whose text or description matches [label], ignoring case.

    With [last] the last such node: for a label that appears twice, e.g. a choice in two sections."""
    want = label.casefold()
    found = None
    for n in nodes(xml_text):
        x1, y1, x2, y2 = n["bounds"]
        if x2 <= x1 or y2 <= y1:
            continue
        for value in (n["text"], n["desc"]):
            v = value.casefold()
            if v == want or (contains and want in v):
                found = (x1 + x2) // 2, (y1 + y2) // 2
                if not last:
                    return found
    return found


def texts(xml_text):
    seen = []
    for n in nodes(xml_text):
        for value in (n["text"], n["desc"]):
            if value and value not in seen:
                seen.append(value)
    return seen


def pref(data, key):
    """A string value from a Preferences DataStore file (protobuf): the first value after [key]."""
    k = key.encode()
    i = data.find(b"\n" + bytes([len(k)]) + k)
    if i < 0:
        return None
    rest = data[i + 2 + len(k):]
    # The value message: ... 0x2a (string_value, field 5) <length> <bytes>.
    m = re.search(rb"\x2a([\x00-\x7f])", rest[:16])
    if not m:
        return None
    n = m.group(1)[0]
    start = m.end()
    return rest[start:start + n].decode("utf-8", "replace")


def report(tsv_text):
    """The results (one "status<TAB>flow<TAB>step<TAB>detail<TAB>screenshot" per line) as Markdown."""
    rows = [line.split("\t") for line in tsv_text.splitlines() if line.strip()]
    failed = sum(1 for r in rows if r[0] == "FAIL")
    lines = [
        "# Emulator test results",
        "",
        f"{len(rows) - failed} of {len(rows)} checks passed." if rows else "No checks ran.",
        "",
        "| | Flow | Step | Detail | Screen |",
        "|---|---|---|---|---|",
    ]
    for r in rows:
        r = (r + [""] * 5)[:5]
        mark = "✅" if r[0] == "OK" else "❌"
        shot = f"[{r[4]}](shots/{r[4]})" if r[4] else ""
        cells = [c.replace("|", "\\|") for c in r[1:4]]
        lines.append(f"| {mark} | {cells[0]} | {cells[1]} | {cells[2]} | {shot} |")
    return "\n".join(lines) + "\n"


def main(argv):
    cmd = argv[1] if len(argv) > 1 else ""
    if cmd == "find" and len(argv) >= 4:
        with open(argv[2], encoding="utf-8") as f:
            hit = find(f.read(), argv[3], contains="--contains" in argv[4:], last="--last" in argv[4:])
        if hit is None:
            return 1
        print(f"{hit[0]} {hit[1]}")
        return 0
    if cmd == "texts" and len(argv) == 3:
        with open(argv[2], encoding="utf-8") as f:
            print("\n".join(texts(f.read())))
        return 0
    if cmd == "pref" and len(argv) == 4:
        with open(argv[2], "rb") as f:
            value = pref(f.read(), argv[3])
        if value is None:
            return 1
        print(value)
        return 0
    if cmd == "report" and len(argv) == 3:
        with open(argv[2], encoding="utf-8") as f:
            sys.stdout.write(report(f.read()))
        return 0
    sys.stderr.write(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
