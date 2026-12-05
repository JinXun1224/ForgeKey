#!/system/bin/sh
# shellcheck disable=SC3043  # Android sh (mksh) implements local
# Scheduled online keybox refresh for the Keymint panel.
#
# The panel writes keybox_auto.conf (enabled, interval_hours, source,
# next_run). This loop wakes every five minutes, and when next_run is due it
# downloads, decodes, archives and rotates the TEE keybox through the same
# privileged helper used by the WebUI.

MODDIR=${0%/*}
case "$MODDIR" in
  /*) ;;
  *) MODDIR=$(cd "$MODDIR" 2>/dev/null && pwd) || MODDIR=${0%/*} ;;
esac

STATE=/data/adb/keymint_panel
CONF=$STATE/keybox_auto.conf
LOG=$STATE/keybox_auto.log
HELPER=$MODDIR/common/omkctl

mkdir -p "$STATE" 2>/dev/null || exit 0

log_line() {
  printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >> "$LOG" 2>/dev/null || true
}

conf_get() {
  sed -n "s/^$1=//p" "$CONF" 2>/dev/null | head -1
}

conf_set() {
  local key=$1 value=$2 tmp
  tmp=$CONF.tmp.$$
  if [ -f "$CONF" ]; then
    grep -v "^$key=" "$CONF" > "$tmp" 2>/dev/null || true
  else
    : > "$tmp"
  fi
  printf '%s=%s\n' "$key" "$value" >> "$tmp"
  chmod 0600 "$tmp" 2>/dev/null || true
  mv -f "$tmp" "$CONF" 2>/dev/null || rm -f "$tmp"
}

b64_decode() {
  if command -v base64 >/dev/null 2>&1; then
    base64 -d 2>/dev/null
  elif command -v busybox >/dev/null 2>&1; then
    busybox base64 -d 2>/dev/null
  else
    return 4
  fi
}

hex_to_bin() {
  if command -v xxd >/dev/null 2>&1; then
    xxd -r -p
  elif command -v busybox >/dev/null 2>&1 && busybox --list 2>/dev/null | grep -qx xxd; then
    busybox xxd -r -p
  elif command -v awk >/dev/null 2>&1; then
    awk 'BEGIN { h="0123456789abcdef" }
      { gsub(/[^0-9a-fA-F]/, ""); s = s $0 }
      END {
        for (i = 1; i < length(s); i += 2) {
          a = index(h, tolower(substr(s, i, 1))) - 1
          b = index(h, tolower(substr(s, i + 1, 1))) - 1
          if (a < 0 || b < 0) exit 2
          printf "%c", a * 16 + b
        }
      }'
  elif command -v busybox >/dev/null 2>&1; then
    busybox awk 'BEGIN { h="0123456789abcdef" }
      { gsub(/[^0-9a-fA-F]/, ""); s = s $0 }
      END {
        for (i = 1; i < length(s); i += 2) {
          a = index(h, tolower(substr(s, i, 1))) - 1
          b = index(h, tolower(substr(s, i + 1, 1))) - 1
          if (a < 0 || b < 0) exit 2
          printf "%c", a * 16 + b
        }
      }'
  else
    return 4
  fi
}

decode_yurikey() {
  b64_decode < "$1" > "$2"
}

decode_integrity() {
  local work=$2.work
  cp -f "$1" "$work" || return 1
  local i=0
  while [ "$i" -lt 10 ]; do
    if ! b64_decode < "$work" > "$work.next"; then
      rm -f "$work" "$work.next"
      return 1
    fi
    mv -f "$work.next" "$work" || return 1
    i=$((i + 1))
  done
  if ! hex_to_bin < "$work" | tr 'A-Za-z' 'N-ZA-Mn-za-m' > "$2"; then
    rm -f "$work" "$2"
    return 1
  fi
  rm -f "$work"
}

run_once() {
  local source interval now raw xml rc
  source=$(conf_get source)
  interval=$(conf_get interval_hours)
  case "$source" in
    yurikey|integrity) ;;
    *) source=yurikey ;;
  esac
  case "$interval" in
    12|24|48|72|120|168) ;;
    *) interval=24 ;;
  esac

  now=$(date +%s)
  log_line "run source=$source interval=${interval}h"

  if ! sh "$HELPER" keybox-download "$source" >/dev/null 2>&1; then
    log_line "download failed source=$source"
    conf_set last_result fail
    conf_set next_run $((now + 1800))
    return 1
  fi

  raw=$STATE/keybox-online-$source.raw
  xml=$STATE/keybox-online-$source.xml
  rm -f "$xml"

  case "$source" in
    yurikey) decode_yurikey "$raw" "$xml" ;;
    integrity) decode_integrity "$raw" "$xml" ;;
  esac
  rc=$?
  if [ "$rc" -ne 0 ] || [ ! -s "$xml" ]; then
    log_line "decode failed source=$source"
    rm -f "$raw" "$xml"
    conf_set last_result fail
    conf_set next_run $((now + 1800))
    return 1
  fi

  if ! grep -Eq '<AndroidAttestation|<Keybox' "$xml" 2>/dev/null; then
    log_line "decoded file is not a keybox source=$source"
    rm -f "$raw" "$xml"
    conf_set last_result fail
    conf_set next_run $((now + 1800))
    return 1
  fi

  if ! sh "$HELPER" keybox-rotate tee "$xml" >/dev/null 2>&1; then
    log_line "rotate failed source=$source"
    rm -f "$raw" "$xml"
    conf_set last_result fail
    conf_set next_run $((now + 1800))
    return 1
  fi

  rm -f "$raw" "$xml"
  conf_set last_run "$now"
  conf_set last_result ok
  conf_set next_run $((now + interval * 3600))
  log_line "rotated tee keybox source=$source"
  sh "$HELPER" restart keymint >/dev/null 2>&1 || true
  return 0
}

while :; do
  enabled=$(conf_get enabled)
  next=$(conf_get next_run)
  now=$(date +%s)
  case "$next" in
    ''|0) next=0 ;;
    *[!0-9]*) next=0 ;;
  esac
  if [ "$enabled" = "1" ] && [ "$now" -ge "$next" ]; then
    run_once
  fi
  sleep 300
done