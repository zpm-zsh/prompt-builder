# prompt-builder

A static page for building a zsh prompt from the zpm-zsh `pr-*` segment plugins: pick segments, arrange them, preview the result and copy a ready `.zshrc` snippet.

## Run locally

```sh
node scripts/dev.mjs
```

Open http://localhost:8080/?local to use the plugins installed in `$PLUGINS_DIR` (default `~/.local/share/zsh/plugins`).

## Tests

```sh
npm ci
npm test
```

The end-to-end tests need the plugins and `@zpm` in `$PLUGINS_DIR` and are skipped without them.

To run a plugin's tests locally, point `PROMPT_BUILDER` at this checkout:

```sh
PROMPT_BUILDER=/path/to/prompt-builder zsh tests/pr-git.test.zsh
```

## Manifest format

Each plugin describes itself in a `prompt.json` in its root. The format is defined by [schema/prompt.schema.json](schema/prompt.schema.json); check a manifest with `node scripts/validate.mjs path/to/prompt.json`.

## CI for a pr-* plugin

Add a workflow to the plugin repository that runs its `tests/*.test.zsh` and validates its manifest:

```yaml
name: test
on: [push, pull_request]
jobs:
  test:
    uses: zpm-zsh/prompt-builder/.github/workflows/plugin-test.yml@main
```
