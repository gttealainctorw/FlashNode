/**
 * Tiny JSON-schema-subset validator used on EVERY AI output (the model's structured-output guarantee is never
 * trusted on its own). Supports object / array / string / number / integer / boolean, enum, required,
 * additionalProperties:false, maxLength/minLength, maxItems/minItems, minimum/maximum. No external deps.
 */
import { SchemaError, type SchemaIssue } from './errors';
import type { JsonSchema } from './types';

export type { JsonSchema } from './types';

export interface ValidationResult {
  readonly ok: boolean;
  readonly issues: readonly SchemaIssue[];
}

const MAX_ISSUES = 25;

function describe(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v;
}

function join(path: string, key: string | number): string {
  return typeof key === 'number' ? `${path}[${key}]` : /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`;
}

function walk(schema: JsonSchema, value: unknown, path: string, issues: SchemaIssue[]): void {
  if (issues.length >= MAX_ISSUES) return;
  const add = (message: string): void => {
    if (issues.length < MAX_ISSUES) issues.push({ path, message });
  };
  switch (schema.type) {
    case 'object': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        add(`expected object, got ${describe(value)}`);
        return;
      }
      const obj = value as Record<string, unknown>;
      for (const key of schema.required ?? []) {
        if (!Object.prototype.hasOwnProperty.call(obj, key) || obj[key] === undefined) {
          issues.push({ path: join(path, key), message: 'required property is missing' });
        }
      }
      for (const key of Object.keys(obj)) {
        const sub = Object.prototype.hasOwnProperty.call(schema.properties, key) ? schema.properties[key] : undefined;
        if (!sub) {
          issues.push({ path: join(path, key), message: 'unexpected property' });
          continue;
        }
        if (obj[key] === undefined) continue;
        walk(sub, obj[key], join(path, key), issues);
      }
      return;
    }
    case 'array': {
      if (!Array.isArray(value)) {
        add(`expected array, got ${describe(value)}`);
        return;
      }
      if (schema.maxItems !== undefined && value.length > schema.maxItems) add(`has ${value.length} items, maximum is ${schema.maxItems}`);
      if (schema.minItems !== undefined && value.length < schema.minItems) add(`has ${value.length} items, minimum is ${schema.minItems}`);
      const limit = Math.min(value.length, 200);
      for (let i = 0; i < limit; i++) walk(schema.items, value[i], join(path, i), issues);
      return;
    }
    case 'string': {
      if (typeof value !== 'string') {
        add(`expected string, got ${describe(value)}`);
        return;
      }
      if (schema.enum && !schema.enum.includes(value)) add(`must be one of: ${schema.enum.join(', ')}`);
      if (schema.maxLength !== undefined && value.length > schema.maxLength) add(`is ${value.length} characters long, maximum is ${schema.maxLength}`);
      if (schema.minLength !== undefined && value.length < schema.minLength) add(`is ${value.length} characters long, minimum is ${schema.minLength}`);
      return;
    }
    case 'number':
    case 'integer': {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        add(`expected ${schema.type}, got ${describe(value)}`);
        return;
      }
      if (schema.type === 'integer' && !Number.isInteger(value)) add('expected an integer');
      if (schema.enum && !schema.enum.includes(value)) add(`must be one of: ${schema.enum.join(', ')}`);
      if (schema.minimum !== undefined && value < schema.minimum) add(`must be >= ${schema.minimum}`);
      if (schema.maximum !== undefined && value > schema.maximum) add(`must be <= ${schema.maximum}`);
      return;
    }
    case 'boolean': {
      if (typeof value !== 'boolean') add(`expected boolean, got ${describe(value)}`);
      return;
    }
  }
}

/** Validates `value` against `schema`; the root path is `$`. */
export function validate(schema: JsonSchema, value: unknown): ValidationResult {
  const issues: SchemaIssue[] = [];
  walk(schema, value, '$', issues);
  return { ok: issues.length === 0, issues };
}

/** Throws `SchemaError` (with every issue and its path) when the value does not match. */
export function assertValid<T>(schema: JsonSchema, value: unknown, raw?: string): T {
  const r = validate(schema, value);
  if (!r.ok) {
    throw new SchemaError(`AI output does not match the schema: ${formatIssues(r.issues, 3)}`, r.issues, raw);
  }
  return value as T;
}

export function formatIssues(issues: readonly SchemaIssue[], max = 8): string {
  const shown = issues.slice(0, max).map((i) => `${i.path}: ${i.message}`);
  if (issues.length > max) shown.push(`(+${issues.length - max} more)`);
  return shown.join('; ');
}

/** Small builders so task schemas stay readable. Every object forbids extra properties (also required by Anthropic). */
export const S = {
  str: (o: { maxLength?: number; minLength?: number; enum?: readonly string[]; description?: string } = {}): JsonSchema => ({ type: 'string', ...o }),
  num: (o: { minimum?: number; maximum?: number; description?: string } = {}): JsonSchema => ({ type: 'number', ...o }),
  int: (o: { minimum?: number; maximum?: number; description?: string } = {}): JsonSchema => ({ type: 'integer', ...o }),
  bool: (description?: string): JsonSchema => (description ? { type: 'boolean', description } : { type: 'boolean' }),
  arr: (items: JsonSchema, o: { maxItems?: number; minItems?: number; description?: string } = {}): JsonSchema => ({ type: 'array', items, ...o }),
  obj: (properties: Record<string, JsonSchema>, required: readonly string[] = Object.keys(properties), description?: string): JsonSchema => ({
    type: 'object',
    properties,
    required,
    additionalProperties: false,
    ...(description ? { description } : {}),
  }),
};

/**
 * Anthropic structured outputs reject numeric / string / array-size constraints (the official SDK strips them and
 * validates client-side). We do the same: the stripped copy goes to the API, the original is used by `validate`.
 */
export function toAnthropicSchema(schema: JsonSchema): Record<string, unknown> {
  const strip = (s: JsonSchema): Record<string, unknown> => {
    switch (s.type) {
      case 'object': {
        const props: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(s.properties)) props[k] = strip(v);
        return {
          type: 'object',
          properties: props,
          required: [...(s.required ?? [])],
          additionalProperties: false,
          ...(s.description ? { description: s.description } : {}),
        };
      }
      case 'array':
        return { type: 'array', items: strip(s.items), ...(s.description ? { description: s.description } : {}) };
      case 'string':
        return { type: 'string', ...(s.enum ? { enum: [...s.enum] } : {}), ...(s.description ? { description: s.description } : {}) };
      case 'number':
      case 'integer':
        return { type: s.type, ...(s.description ? { description: s.description } : {}) };
      case 'boolean':
        return { type: 'boolean', ...(s.description ? { description: s.description } : {}) };
    }
  };
  return strip(schema);
}

/** Human-readable contract appended to the system prompt for providers without native schema support. */
export function schemaInstruction(schema: JsonSchema, lang: 'es' | 'en' = 'en'): string {
  const text = JSON.stringify(schema);
  return lang === 'es'
    ? `Responde SOLO con un objeto JSON válido (sin texto antes o después, sin bloques de código) que cumpla este esquema JSON: ${text}`
    : `Reply ONLY with one valid JSON object (no text before or after, no code fences) that satisfies this JSON schema: ${text}`;
}
