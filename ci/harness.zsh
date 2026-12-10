#!/usr/bin/env zsh
# Test harness shared by the pr-* plugin tests.
# Source it from a tests/*.test.zsh file; end the file with harness_finish.

typeset -gi _T_PASS=0 _T_FAIL=0
: ${PLUGINS_DIR:=$HOME/.local/share/zsh/plugins}

assert_eq() {
  local expected="$1" actual="$2" name="$3"
  if [[ "$expected" == "$actual" ]]; then
    (( _T_PASS++ ))
  else
    (( _T_FAIL++ ))
    print -u2 -r -- "FAIL: $name"
    print -u2 -r -- "  expected: '$expected'"
    print -u2 -r -- "  actual:   '$actual'"
  fi
}

assert_match() {
  local pattern="$1" actual="$2" name="$3"
  if [[ "$actual" =~ $pattern ]]; then
    (( _T_PASS++ ))
  else
    (( _T_FAIL++ ))
    print -u2 -r -- "FAIL: $name"
    print -u2 -r -- "  pattern: '$pattern'"
    print -u2 -r -- "  actual:  '$actual'"
  fi
}

# load_plugin <name>: source the *.plugin.zsh of $PLUGINS_DIR/zpm-zsh---<name>
# the way zpm does, so the plugin sees its own path in $ZERO.
load_plugin() {
  local -a files=( "$PLUGINS_DIR/zpm-zsh---$1"/*.plugin.zsh(N) )
  if (( $#files != 1 )); then
    print -u2 -r -- "load_plugin: expected one *.plugin.zsh in $PLUGINS_DIR/zpm-zsh---$1, found $#files"
    return 1
  fi
  [[ -d "${files[1]:h}/functions" ]] && fpath+=( "${files[1]:h}/functions" )
  (){ local ZERO="$files[1]"; source "$files[1]"; }
}

# render <string>: expand a prompt string as zsh would, without the %{ %} markers.
render() {
  setopt local_options prompt_subst
  local s="${1//(%\{|%\})/}"
  print -rn -- ${(%e)s}
}

# plain <string>: like render, with colour escapes removed too.
plain() {
  setopt local_options extended_glob
  local out="$(render "$1")"
  out="${out//$'\e'\]8;[^$'\e'$'\a']#($'\e'\\|$'\a')/}"
  print -rn -- "${out//$'\e'\[[0-9;]#m/}"
}

# run_hooks [status]: call every precmd function with $? set to status (default 0).
run_hooks() {
  local f st=${1:-0}
  for f in $precmd_functions; do
    (( st == 0 )) || (){ return $st }
    "$f"
  done
}

harness_finish() {
  print -r -- "PASS=$_T_PASS FAIL=$_T_FAIL"
  exit $(( _T_FAIL > 0 ? 1 : 0 ))
}
