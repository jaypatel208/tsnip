#!/bin/sh
# Audit and gesture-test a /wrapped story page on emulated phones, landscape and desktop.
# Usage: tests/wrapped/check.sh <url, or a page under public/>
# Needs Node 22+ and Google Chrome. Prints one line per run; any failure is listed under it.
set -e
U="$1"
D=$(dirname "$0")
# A file under public/ is served over HTTP like production, so absolute paths
# such as /wrapped/2026/music.mp3 resolve the same way they do on Vercel.
case "$U" in
  http*) ;;
  *)
    F=$(realpath "$U"); ROOT=$(realpath "$D/../../public")
    PORT=$(python3 -c "import socket; s = socket.socket(); s.bind(('127.0.0.1', 0)); print(s.getsockname()[1])")
    python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$ROOT" >/dev/null 2>&1 &
    SERVER=$!; trap 'kill $SERVER 2>/dev/null' EXIT; sleep 1
    REL=${F#"$ROOT"/}; REL=${REL%index.html}
    U="http://127.0.0.1:$PORT/$REL"
    ;;
esac
report() {
  python3 -c "
import sys, json
r = json.loads(sys.stdin.read())
a = r.get('audit') or {}
fails = a.get('fails', []) + [g for g in r.get('gestures', []) if not g['ok']]
head = '$1 $2x$3'
if 'audit' in r: head += f\" checked {a.get('checked')} text, lowest contrast {a.get('min')}\"
if 'passed' in r: head += f\" gestures {r['passed']}\"
print(head, '| failures', len(fails), '| page errors', len(r.get('errors', [])), r.get('fatal', ''))
for f in fails[:12]: print('    ', f)
"
}
for mode in audit-page audit-story; do
  for dev in "412 915 3.5" "412 790 3.5" "390 844 3" "390 664 3" "360 740 3" "915 412 3.5" "1440 900 1"; do
    set -- $dev
    node "$D/cdp.js" "$U" $mode $1 $2 $3 | report $mode $1 $2
  done
done
for dev in "412 915 3.5" "412 790 3.5" "390 844 3" "390 664 3" "360 740 3"; do
  set -- $dev
  node "$D/cdp.js" "$U" gestures $1 $2 $3 | report gestures $1 $2
done
