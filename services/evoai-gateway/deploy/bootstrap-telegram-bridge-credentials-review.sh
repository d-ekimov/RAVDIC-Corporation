#!/bin/bash
# Review-only owner-run wrapper. Does not install, start or enable either bot bridge.
set -euo pipefail
set +x
umask 077
if [[ $EUID -ne 0 || $# -ne 2 || "$1" != "--apply-reviewed-owner-bootstrap" || ! "$2" =~ ^[0-9a-f]{64}$ ]]; then
  echo BOOTSTRAP_EXPLICIT_REVIEW_REQUIRED >&2; exit 1
fi
root=/opt/ravdic/evoai-telegram-bridge/current
source="$root/src/telegram-bot-bootstrap-candidate.mjs"
creds=/etc/ravdic/evoai-telegram-bridge-credentials
if [[ ! -d "$root" || "$(/usr/bin/readlink -f "$root")" != "$root" || "$(/usr/bin/stat -c '%u' "$root")" != 0 ]]; then echo BOOTSTRAP_RELEASE_STOP >&2; exit 1; fi
if [[ ! -f "$source" || -L "$source" || "$(/usr/bin/stat -c '%u' "$source")" != 0 ]]; then echo BOOTSTRAP_RELEASE_STOP >&2; exit 1; fi
if [[ -e "$creds" || -L "$creds" ]]; then echo BOOTSTRAP_CREDENTIAL_DESTINATION_EXISTS_STOP >&2; exit 1; fi
printf '%s  %s\n' "$2" "$source" | /usr/bin/sha256sum --check --status
for bot in evo vexa; do
  unit="evoai-telegram-bridge@$bot.service"
  if /usr/bin/systemctl is-active --quiet "$unit"; then echo BOOTSTRAP_BRIDGE_ALREADY_ACTIVE_STOP >&2; exit 1; fi
  state="$(/usr/bin/systemctl is-enabled "$unit" 2>/dev/null || true)"
  if [[ "$state" != disabled && "$state" != static ]]; then echo BOOTSTRAP_UNIT_NOT_DISABLED_STOP >&2; exit 1; fi
done
# Hidden administrator DB password; not sudo, never a command line or environment value.
trap 'unset db_password' EXIT
IFS= read -r -s -p 'Enter RAVDIC Cloud DATABASE administrator password (hidden): ' db_password </dev/tty
printf '\n' >/dev/tty
test -n "$db_password"
printf '%s' "$db_password" | /usr/bin/env -i PATH=/usr/bin:/bin /usr/bin/node "$source" --apply-reviewed-owner-bootstrap
unset db_password
