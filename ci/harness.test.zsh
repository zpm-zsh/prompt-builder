#!/usr/bin/env zsh
source ${0:A:h}/harness.zsh

assert_eq a a 'assert_eq passes on equal strings'
assert_match '^a.c$' abc 'assert_match passes on a matching pattern'

foo=BAR
assert_eq 'x BAR y' "$(render 'x %{%}${foo} y')" 'render expands parameters and strips %{ %}'

typeset -ga precmd_functions=( _t_hook )
_t_hook() { typeset -g hooked=1 }
run_hooks
assert_eq 1 "$hooked" 'run_hooks calls precmd_functions'

load_plugin colors
assert_match $'\e\\[1m' "$c[bold]" 'load_plugin sources a plugin from PLUGINS_DIR'

assert_eq 'red x' "$(plain '%{$c[red]%}red%{$c[reset]%} x')" 'plain strips colour escapes'

harness_finish
