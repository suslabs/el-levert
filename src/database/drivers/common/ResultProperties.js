const dataProps = Object.freeze(["data", "info"]),
    infoProps = Object.freeze(["lastID", "changes"]),
    passthroughProps = Object.freeze(["toJSON"]);

const targetProp = "obj";

const infoDefaults = Object.freeze({
    lastID: 0,
    changes: 0
});

export { dataProps, infoProps, passthroughProps, targetProp, infoDefaults };
