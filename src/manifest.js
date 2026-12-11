import Ajv2020 from 'ajv/dist/2020.js';
import schema from '../schema/prompt.schema.json' with { type: 'json' };
import flags from '../schema/flags.json' with { type: 'json' };
import styleNames from '../schema/styles.json' with { type: 'json' };

const STYLES = new Set(styleNames);

const validateSchema = new Ajv2020({ allErrors: true }).compile(schema);

const PLACEHOLDER = /\{([A-Za-z0-9_]+)\}/g;

function schemaErrors(errors) {
  return errors.map((e) => {
    const extra = e.params.additionalProperty ? ` "${e.params.additionalProperty}"` : '';
    return `${e.instancePath || '/'} ${e.message}${extra}`;
  });
}

function semanticErrors(m) {
  const errors = [];
  const settings = new Set(Object.keys(m.settings));
  if (m.side && m.target !== 'segment') {
    errors.push(`side "${m.side}" is only allowed when target is "segment"`);
  }

  for (const [name, spec] of Object.entries(m.settings)) {
    if (typeof spec.default !== spec.type) {
      errors.push(`setting "${name}": default must be a ${spec.type}`);
    }
  }

  const seen = new Set();
  for (const v of m.variants) {
    if (seen.has(v.id)) errors.push(`duplicate variant id "${v.id}"`);
    seen.add(v.id);
  }

  for (const v of m.variants) {
    for (const [key, value] of Object.entries(v.when ?? {})) {
      const flag = flags[key];
      if (!flag) {
        errors.push(`variant "${v.id}": when uses "${key}", which is not a flag`);
      } else if (flag.type === 'bool' ? typeof value !== 'boolean' : !flag.values.includes(value)) {
        errors.push(`variant "${v.id}": when "${key}" cannot be ${JSON.stringify(value)}`);
      }
    }
  }

  for (const v of m.variants) {
    for (const span of v.sample) {
      for (const style of span.style ?? []) {
        if (!STYLES.has(style)) errors.push(`variant "${v.id}": style "${style}" is not a zpm-zsh/colors name`);
      }
      for (const [, name] of span.text.matchAll(PLACEHOLDER)) {
        if (!settings.has(name)) {
          errors.push(`variant "${v.id}": sample uses {${name}}, which is not a setting`);
        }
      }
    }
  }

  for (const rule of m.width ?? []) {
    if (!settings.has(rule.below)) {
      errors.push(`width rule: "${rule.below}" is not a setting`);
    } else if (m.settings[rule.below].type !== 'number') {
      errors.push(`width rule: "${rule.below}" is not a number setting`);
    }
    if (!seen.has(rule.variant)) {
      errors.push(`width rule: variant "${rule.variant}" does not exist`);
    } else if (m.variants.find((v) => v.id === rule.variant).when) {
      errors.push(`width rule: variant "${rule.variant}" is chosen by width, so it cannot have "when"`);
    }
  }
  return errors;
}

export function validateManifest(manifest) {
  if (!validateSchema(manifest)) {
    return { ok: false, errors: schemaErrors(validateSchema.errors) };
  }
  const errors = semanticErrors(manifest);
  return { ok: errors.length === 0, errors };
}
