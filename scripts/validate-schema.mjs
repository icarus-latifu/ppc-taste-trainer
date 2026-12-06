function matchesType(value, expected) {
  if (expected === "null") return value === null;
  if (expected === "array") return Array.isArray(value);
  if (expected === "object") return value !== null && typeof value === "object" && !Array.isArray(value);
  if (expected === "integer") return typeof value === "number" && Number.isInteger(value);
  if (expected === "number") return typeof value === "number" && Number.isFinite(value);
  return typeof value === expected;
}

/** True only for a real calendar date in YYYY-MM-DD form (rejects 2026-13-45, 2026-02-30). */
export function isValidIsoDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

/** Only absolute http(s) URLs are allowed; rejects javascript:, data:, file: and relative URLs. */
export function isSafeHttpUrl(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function validateFormat(value, format, path, errors) {
  if (typeof value !== "string") return;
  if (format === "date" && !isValidIsoDate(value)) {
    errors.push(`${path}: expected a real YYYY-MM-DD date, got "${value}"`);
  }
  if (format === "uri" && !isSafeHttpUrl(value)) {
    errors.push(`${path}: expected an http(s) URL, got "${value}"`);
  }
}

export function validateAgainstSchema(data, schema, path = "$") {
  const errors = [];

  if (schema.type) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!allowed.some((t) => matchesType(data, t))) {
      errors.push(
        `${path}: expected type ${allowed.join("|")}, got ${
          data === null ? "null" : Array.isArray(data) ? "array" : typeof data
        }`
      );
      return errors;
    }
  }

  if (data === null) return errors;

  if (schema.enum && !schema.enum.includes(data)) {
    errors.push(`${path}: value "${data}" not in enum [${schema.enum.join(", ")}]`);
  }

  if (typeof data === "string") {
    if (schema.minLength !== undefined && data.length < schema.minLength) {
      errors.push(`${path}: string length ${data.length} < minLength ${schema.minLength}`);
    }
    if (schema.format) {
      validateFormat(data, schema.format, path, errors);
    }
  }

  if (typeof data === "number") {
    if (schema.minimum !== undefined && data < schema.minimum) {
      errors.push(`${path}: value ${data} < minimum ${schema.minimum}`);
    }
    if (schema.maximum !== undefined && data > schema.maximum) {
      errors.push(`${path}: value ${data} > maximum ${schema.maximum}`);
    }
  }

  if (Array.isArray(data)) {
    if (schema.minItems !== undefined && data.length < schema.minItems) {
      errors.push(`${path}: array length ${data.length} < minItems ${schema.minItems}`);
    }
    if (schema.items) {
      data.forEach((item, index) => {
        errors.push(...validateAgainstSchema(item, schema.items, `${path}[${index}]`));
      });
    }
  }

  if (typeof data === "object" && !Array.isArray(data)) {
    const props = schema.properties || {};
    for (const req of schema.required || []) {
      if (!(req in data)) {
        errors.push(`${path}: missing required property "${req}"`);
      }
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(data)) {
        if (!(key in props)) {
          errors.push(`${path}: unexpected property "${key}"`);
        }
      }
    }
    for (const [key, propSchema] of Object.entries(props)) {
      if (key in data) {
        errors.push(...validateAgainstSchema(data[key], propSchema, `${path}.${key}`));
      }
    }
  }

  return errors;
}
