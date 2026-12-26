// The core's app tools (init.app_tools, docs/host-protocol-v2.md "App tools") as the zod shapes the Agent SDK's
// `tool()` takes. Every input schema comes from the core in the JSON Schema subset of §3.4 (type, properties,
// required, enum, minLength, maxLength, minimum, maximum, minItems, maxItems, items, description); this file holds
// no tool, limit or word of its own. The schema only lets a model be refused early and specifically: the core
// validates every call again and is the only judge. tests/adapter-framing.test.mjs holds it to every schema the
// core emits (tests/fixtures/app-tools.json). Imports only zod and the protocol's types.

import { z } from 'zod';
import type { JsonSchema } from '../shared/protocol.ts';

/** The zod type of one schema of the subset. A property's `.optional()` and `.describe()` are its object's
 *  (`shapeOf`), in that order, as the tools were written before the core sent them. */
export function zodOf(s: JsonSchema): z.ZodType {
  switch (s.type) {
    case 'string': {
      if (s.enum) return z.enum(s.enum as [string, ...string[]]);
      let t = z.string();
      if (s.minLength !== undefined) t = t.min(s.minLength);
      if (s.maxLength !== undefined) t = t.max(s.maxLength);
      return t;
    }
    case 'integer':
    case 'number': {
      let t = s.type === 'integer' ? z.number().int() : z.number();
      if (s.minimum !== undefined) t = t.min(s.minimum);
      if (s.maximum !== undefined) t = t.max(s.maximum);
      return t;
    }
    case 'boolean':
      return z.boolean();
    case 'array': {
      let t = z.array(zodOf(s.items ?? {}));
      if (s.minItems !== undefined) t = t.min(s.minItems);
      if (s.maxItems !== undefined) t = t.max(s.maxItems);
      return t;
    }
    case 'object':
      return z.object(shapeOf(s));
    default:
      throw new Error(`a schema of type ${String(s.type)} is not in the subset the core sends`);
  }
}

/** An object schema's properties as a zod shape: a property the schema does not require is optional. */
export function shapeOf(s: JsonSchema): z.ZodRawShape {
  const required = new Set(s.required ?? []);
  const shape: Record<string, z.ZodType> = {};
  for (const [key, p] of Object.entries(s.properties ?? {})) {
    let t: z.ZodType = zodOf(p);
    if (!required.has(key)) t = t.optional();
    if (p.description !== undefined) t = t.describe(p.description);
    shape[key] = t;
  }
  return shape;
}
