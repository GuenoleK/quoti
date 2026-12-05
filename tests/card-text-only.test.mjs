import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { loadFunctions } from "./source-functions.mjs";

const imageExportUtils = loadFunctions("src/shared/utils/image-export.util.ts", ["removeHiddenMediaForExport"]);

test("card-template.css hides multi-image media grids in text-only / hidden mode", () => {
  const cssPath = path.resolve("src/card-generator/card-template.css");
  const css = fs.readFileSync(cssPath, "utf8");

  const gridRuleIndex = css.indexOf('.context-card__media[data-media-layout="grid"]');
  const hiddenRuleIndex = css.indexOf(".context-card__media[hidden]");
  const textOnlyRuleIndex = css.indexOf('.context-card[data-card-content-mode="text-only"] .context-card__media');

  assert.notEqual(gridRuleIndex, -1, "grid layout rule should exist");
  assert.notEqual(hiddenRuleIndex, -1, "hidden media rule should exist");
  assert.notEqual(textOnlyRuleIndex, -1, "text-only media hiding rule should exist");
  assert.ok(
    hiddenRuleIndex > gridRuleIndex,
    "hidden media rule must appear after [data-media-layout=\"grid\"] so it overrides display: block"
  );
});

test("removeHiddenMediaForExport removes media nodes in text-only mode and hidden media nodes otherwise", () => {
  let removed = [];
  const createNode = (id) => ({
    id,
    remove() {
      removed.push(id);
    }
  });

  const mediaNodes = [createNode("grid-media"), createNode("related-media")];
  const hiddenNodes = [createNode("hidden-media")];

  const textOnlyCard = {
    dataset: { cardContentMode: "text-only" },
    querySelectorAll(selector) {
      assert.equal(selector, ".context-card__media");
      return mediaNodes;
    }
  };

  imageExportUtils.removeHiddenMediaForExport(textOnlyCard);
  assert.deepEqual(removed, ["grid-media", "related-media"]);

  removed = [];
  const withMediaCard = {
    dataset: { cardContentMode: "with-media" },
    querySelectorAll(selector) {
      assert.equal(selector, ".context-card__media[hidden]");
      return hiddenNodes;
    }
  };

  imageExportUtils.removeHiddenMediaForExport(withMediaCard);
  assert.deepEqual(removed, ["hidden-media"]);
});
