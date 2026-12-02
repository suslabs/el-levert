import { afterEach, expect, test } from "vitest";

import { cleanupRuntime, createRuntime } from "../../helpers/runtimeHarness.js";

let runtime;

afterEach(async () => {
    await cleanupRuntime(runtime);
});

test("loads global sources independently of the AI manager", async () => {
    runtime = await createRuntime({ loadManagers: false });

    const { default: KnowledgeManager } = await import("../../../src/managers/misc/KnowledgeManager.js");
    const { default: Sources } = await import("../../../src/sources/Sources.js");
    const { default: KnowledgeSourceTypes } = await import("../../../src/sources/KnowledgeSourceTypes.js");
    const { gregtech, wikipedia } = Sources;

    await runtime.client.loadComponents(
        "managers",
        { knowledgeManager: KnowledgeManager },
        { knowledgeManager: [true, { definitions: { gregtech, wikipedia } }] }
    );

    const { sources } = runtime.client.knowledgeManager;
    const docs = sources.get(KnowledgeSourceTypes.gameDocs);
    const wiki = sources.get(KnowledgeSourceTypes.wiki);

    expect(docs.search("overclocking", 1)).toHaveLength(1);
    expect(wiki.getLanguage()).toBe("en");
    expect(runtime.client.aiManager).toBeUndefined();
});
