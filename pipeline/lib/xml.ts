import { XMLParser, type X2jOptions } from "fast-xml-parser";

import { decodeEntities } from "./normalize";

/**
 * Text is never coerced to numbers: "001" and "2612.10" must survive as identifiers.
 * Entities are decoded by the accessors below, because the parser skips numeric ones ("&#xed;").
 */
export function createXmlParser(options: X2jOptions = {}): XMLParser {
  return new XMLParser({
    ignoreAttributes: false,
    parseTagValue: false,
    parseAttributeValue: false,
    processEntities: false,
    ...options,
  });
}

function isNode(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Child elements with this name, whether the parser produced none, one or many. */
export function children(node: unknown, name: string): unknown[] {
  const value = isNode(node) ? node[name] : undefined;
  if (value === undefined || value === null) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

/** First element at a nested path. */
export function child(node: unknown, ...path: string[]): unknown {
  return path.reduce<unknown>((current, name) => children(current, name)[0], node);
}

export function attribute(node: unknown, name: string): string | undefined {
  const value = isNode(node) ? node[`@_${name}`] : undefined;
  return typeof value === "string" ? decodeEntities(value) : undefined;
}

function rawTextOf(node: unknown): string {
  const text = isNode(node) ? node["#text"] : node;
  return typeof text === "string" ? text : "";
}

/** Text content of an element that has no child elements. */
export function textOf(node: unknown): string {
  return decodeEntities(rawTextOf(node)).trim();
}

/** Text content of a parser stop node, whose raw XML may include inline markup. */
export function markupTextOf(node: unknown): string {
  // Tags go first: once entities are decoded, "p&lt;0.05" would look like the start of one.
  return decodeEntities(rawTextOf(node).replace(/<[^>]*>/g, ""))
    .replace(/\s+/g, " ")
    .trim();
}
