#!/bin/sh
set -eu

# Check the actual archived executable. A correctly signed framework can
# still fail to load before main if dyld cannot resolve its install name.
[ -n "${CI_ARCHIVE_PATH:-}" ] || exit 0
app="$CI_ARCHIVE_PATH/Products/Applications/CodexMobile.app"
exe="$app/CodexMobile"
framework="WebRTC.framework/WebRTC"
test -f "$app/Frameworks/$framework" || {
    echo "error: WebRTC is missing from the app bundle" >&2
    exit 1
}
xcrun otool -L "$exe" | awk -v name="@rpath/$framework" '$1 == name { found=1 } END { exit !found }' || {
    echo "error: CodexMobile is missing its WebRTC dependency" >&2
    exit 1
}
xcrun otool -l "$exe" | awk '
    $1 == "cmd" { runpath = ($2 == "LC_RPATH") }
    runpath && $1 == "path" && $2 == "@executable_path/Frameworks" { found=1 }
    END { exit !found }
' || {
    echo "error: CodexMobile cannot resolve WebRTC at launch. Check LD_RUNPATH_SEARCH_PATHS." >&2
    exit 1
}
