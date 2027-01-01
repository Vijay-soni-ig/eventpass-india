#!/usr/bin/env bash
# scripts/staging/auto-update.sh: updates once per new commit, never retries a broken one in a loop, and only in the test folder.
set -Eeuo pipefail
here=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
fail() { echo "FAIL: $1"; exit 1; }

# A docker that only writes down what it was asked; it fails on "build" when $work/broken exists.
mkdir "$work/bin"
cat > "$work/bin/docker" <<'D'
#!/usr/bin/env bash
echo "$*" >> "$WORK/docker.log"
case "$*" in
  "network inspect"*) [ -f "$WORK/live" ] ;;
  *" build "*) [ ! -f "$WORK/broken" ] ;;
esac
D
chmod +x "$work/bin/docker"
export WORK=$work PATH=$work/bin:$PATH CRON_FILE=$work/cron LOG_FILE=$work/log
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.test GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.test

git init -q -b main "$work/origin"
mkdir -p "$work/origin/scripts/staging"
cp "$here/scripts/staging/auto-update.sh" "$work/origin/scripts/staging/"
commit() { echo "$1" > "$work/origin/version"; git -C "$work/origin" add -A; git -C "$work/origin" commit -qm "$1"; }
commit one
git clone -q "$work/origin" "$work/site"
run() { : > "$work/docker.log"; bash "$work/site/scripts/staging/auto-update.sh" "$@"; }
ups() { grep -c " up " "$work/docker.log" || true; }

run > /dev/null 2>&1 && fail "ran outside the test site's folder"
touch "$work/site/.env.staging"

run > /dev/null; [ "$(ups)" = 1 ] || fail "first run did not update"
run > /dev/null; [ "$(ups)" = 0 ] || fail "updated again without new code"

commit two; run > /dev/null
[ "$(ups)" = 1 ] && [ "$(cat "$work/site/version")" = two ] || fail "new code was not picked up"
grep -q behind-live "$work/docker.log" && fail "used the live site's file without a live site"

touch "$work/broken"; commit three
run > "$work/out" 2>&1 && fail "a failed build was reported as fine"
grep -q FAILED "$work/out" && [ "$(ups)" = 0 ] || fail "a failed build still replaced the running site"
run > /dev/null; [ ! -s "$work/docker.log" ] || fail "the broken commit was built again"
rm "$work/broken"; touch "$work/live"; commit four; run > /dev/null
[ "$(ups)" = 1 ] && grep -q "behind-live.yml.* up " "$work/docker.log" || fail "did not recover, or ignored the live site"

run --install > /dev/null; grep -q "^\*/5 .*$work/site/scripts/staging/auto-update.sh" "$work/cron" || fail "no cron line"
run --remove > /dev/null; [ ! -e "$work/cron" ] || fail "cron line stayed"
echo "auto-update: ok"
