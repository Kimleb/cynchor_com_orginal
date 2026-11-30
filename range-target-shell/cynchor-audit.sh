# Sourced by login shells (/etc/profile). Reports each executed command line to the platform via an OSC 7777 sequence.
__cynchor_audit() {
  local h n cmd
  h=$(HISTTIMEFORMAT= history 1) || return 0
  read -r n cmd <<<"$h"
  [ -n "$n" ] && [ "$n" != "${__cynchor_last:-}" ] || return 0
  __cynchor_last=$n
  printf '\033]7777;cynchor-cmd;%s\007' "$(printf '%s' "$cmd" | base64 | tr -d '\n')"
}
PROMPT_COMMAND=__cynchor_audit
