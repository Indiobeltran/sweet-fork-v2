import assert from "node:assert/strict";
import test from "node:test";

// @ts-expect-error Node's strip-types runner needs explicit TypeScript extensions.
import { isPreviewDeployment } from "./preview-guard.ts";

test("any of the three signals marks a preview", () => {
  const saved = { context: process.env.CONTEXT, deploy: process.env.NEXT_PUBLIC_DEPLOY_CONTEXT };
  delete process.env.CONTEXT;
  delete process.env.NEXT_PUBLIC_DEPLOY_CONTEXT;

  try {
    assert.equal(isPreviewDeployment(["thesweetfork.com"]), false);
    assert.equal(isPreviewDeployment([null, "deploy-preview-3--sweet-fork-v2.netlify.app:443"]), true);
    process.env.CONTEXT = "branch-deploy";
    assert.equal(isPreviewDeployment(["thesweetfork.com"]), true);
    delete process.env.CONTEXT;
    process.env.NEXT_PUBLIC_DEPLOY_CONTEXT = "deploy-preview";
    assert.equal(isPreviewDeployment(["thesweetfork.com"]), true);
  } finally {
    if (saved.context === undefined) delete process.env.CONTEXT;
    else process.env.CONTEXT = saved.context;
    if (saved.deploy === undefined) delete process.env.NEXT_PUBLIC_DEPLOY_CONTEXT;
    else process.env.NEXT_PUBLIC_DEPLOY_CONTEXT = saved.deploy;
  }
});
