# Runs inside an interactive zsh started by e2e.test.js, after the generated
# ~/.zshrc has loaded zpm and the snippet. Prints what the shell ended up with.
source "$E2E_HARNESS"

# The sync cache turns zpm into a no-op; the cold path leaves the real command.
# Read it before the async cache runs, which restores zpm.
print -r -- "ZPM=${${functions[zpm]//[[:space:]]/}:-noop}"

# A script has no prompt, so sched never fires; run what zpm scheduled
# (cache generation on a cold start, the async cache on a warm one).
local -i guard=0
while (( ${#zsh_scheduled_events} && guard++ < 20 )); do
  local entry="${zsh_scheduled_events[1]}"
  sched -1
  eval "${entry#*:*:}"
done

run_hooks
# plain expands the prompt; the %{ %} markers its variables produce are left in the result
shown() { local s="$(plain "$1")"; print -rn -- "${s//(%\{|%\})/}"; }
print -r -- "PROMPT=$(shown "$PROMPT")"
print -r -- "RPROMPT=$(shown "$RPROMPT")"
print -r -- "PLUGINS=${(j: :)${(ko)_ZPM_plugins_full}}"
