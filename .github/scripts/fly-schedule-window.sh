#!/usr/bin/env bash
# Morocco has been permanently GMT since 2026-09-20 (project's casablanca-tz.ts).
# Use the actual UTC clock rather than the scheduled event's nominal time, or
# a runner's potentially outdated Africa/Casablanca tzdata. Conservative cutoffs
# protect the 07:55 pre-warm and 08:00–23:45 business window.
# Return 0 only when the action is safe now; fail closed on invalid input/clock.
fly_window_allowed() {
  local action="$1" clock hours minutes value
  clock=$(date -u +%H%M) || return 1
  [[ "$clock" =~ ^([01][0-9]|2[0-3])[0-5][0-9]$ ]] || return 1
  hours=${clock:0:2}; minutes=${clock:2:2}
  value=$((10#$hours * 60 + 10#$minutes))
  case "$action" in
    night) ((value < 5 * 60)) ;;
    start) ((value >= 7 * 60 + 45 && value < 23 * 60 + 45)) ;;
    keepalive) ((value >= 7 * 60 + 45 && value < 12 * 60 + 30)) ;;
    *) return 1 ;;
  esac
}
