import { afterEach, expect, test, vi } from "vitest";

import { cleanupRuntime, createRuntime } from "../../helpers/runtimeHarness.js";

let runtime;

afterEach(async () => {
    await cleanupRuntime(runtime);
});

test("loads global sources independently of the AI manager", async () => {
    runtime = await createRuntime({ loadManagers: false });

    const KnowledgeManager = (await import("../../../src/managers/misc/KnowledgeManager.js")).default;
    const Sources = (await import("../../../src/sources/Sources.js")).default;
    const KnowledgeSourceTypes = (await import("../../../src/sources/KnowledgeSourceTypes.js")).default;
    const { gregtech, wikipedia } = Sources;

    await runtime.client.loadComponents(
        "managers",
        { knowledgeManager: KnowledgeManager },
        { knowledgeManager: [true, { definitions: { gregtech, wikipedia } }] }
    );

    const sources = runtime.client.knowledgeManager.sources;
    const docs = sources.get(KnowledgeSourceTypes.gameDocs);
    const wiki = sources.get(KnowledgeSourceTypes.wiki);

    expect(docs.search("overclocking", 1)).toHaveLength(1);
    expect(wiki.getLanguage()).toBe("en");
    expect(runtime.client.aiManager).toBeUndefined();

    const manager = runtime.client.knowledgeManager,
        httpAgent = { destroy: vi.fn() },
        httpsAgent = { destroy: vi.fn() };

    manager.http.defaults.httpAgent = httpAgent;
    manager.http.defaults.httpsAgent = httpsAgent;

    manager.unload();
    expect(httpAgent.destroy).toHaveBeenCalledOnce();
    expect(httpsAgent.destroy).toHaveBeenCalledOnce();
});
