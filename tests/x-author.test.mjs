import assert from "node:assert/strict";
import test from "node:test";
import { loadFunctions } from "./source-functions.mjs";

class Element {
  constructor(tagName, ...children) {
    this.tagName = tagName;
    this.childNodes = children.map((child) => typeof child === "string" ? { nodeType: 3, textContent: child } : child);
  }
  get textContent() { return this.childNodes.map((child) => child.textContent).join(""); }
  querySelectorAll(tag) {
    return this.childNodes.flatMap((child) => child instanceof Element
      ? [...(child.tagName.toLowerCase() === tag ? [child] : []), ...child.querySelectorAll(tag)] : []);
  }
}
class Image extends Element {
  constructor(alt) { super("IMG"); this.alt = alt; }
}
const span = (...children) => new Element("SPAN", ...children);
const { readAuthorName } = loadFunctions("src/extension/content/x-post-extractor.ts", [
  "readAuthorName", "readTweetTextBlockContent", "normalizePostContent", "normalizeText", "isAuthorSeparator"
], { Node: { TEXT_NODE: 3 }, HTMLElement: Element, HTMLImageElement: Image });

for (const [label, name, expected] of [
  ["plain text", span("Alice"), "Alice"],
  ["image-only flag", span(new Image("🇩🇿")), "🇩🇿"],
  ["mixed nested name", span("Alice ", span(new Image("👩🏽‍💻")), " ✨"), "Alice 👩🏽‍💻 ✨"],
  ["multiple emoji images", span(new Image("🇫🇷"), new Image("🇩🇿")), "🇫🇷🇩🇿"],
  ["native emoji text", span("🇩🇿"), "🇩🇿"],
  ["missing name", span(""), "Unknown author"]
]) {
  test(`author: ${label}`, () => {
    const block = new Element("DIV", name, span("@someone"), span("·"));
    assert.equal(readAuthorName(block), expected);
  });
}
test("missing author block", () => assert.equal(readAuthorName(null), "Unknown author"));
