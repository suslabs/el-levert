-- up
CREATE TABLE 'Tags_new' (
    'aliasName' TEXT DEFAULT NULL CHECK (aliasName IS NULL OR trim(aliasName) != ''),
    'name' TEXT NOT NULL CHECK (trim(name) != ''),
    'body' TEXT,
    'owner' TEXT NOT NULL CHECK (trim(owner) != ''),
    'args' TEXT DEFAULT NULL,
    'registered' INTEGER,
    'lastEdited' INTEGER,
    'type' BLOB NOT NULL DEFAULT X'00',
    PRIMARY KEY('name'),
    FOREIGN KEY('owner') REFERENCES Quotas('user')
) STRICT;

INSERT INTO Tags_new ('aliasName', 'name', 'body', 'owner', 'args', 'registered', 'lastEdited', 'type')
SELECT
    aliasName,
    name,
    body,
    owner,
    args,
    registered,
    lastEdited,
    CASE typeof(type)
        WHEN 'blob' THEN
            CASE
                WHEN length(type) = 0 THEN X'00'
                ELSE substr(type, 1, 1)
            END
        ELSE unhex(printf('%02X', coalesce(type, 0) & 255))
    END
FROM Tags;

DROP TABLE Tags;
ALTER TABLE Tags_new RENAME TO Tags;

CREATE INDEX 'idx_Tags_owner' ON 'Tags' ('owner');
CREATE INDEX 'idx_Tags_aliasName' ON 'Tags' ('aliasName');
CREATE INDEX 'idx_Tags_type' ON 'Tags' ('type');
CREATE INDEX 'idx_Tags_owner_type' ON 'Tags' ('owner', 'type');
CREATE INDEX 'idx_Quotas_quota' ON 'Quotas' ('quota');
CREATE INDEX 'idx_Quotas_count' ON 'Quotas' ('count');
CREATE INDEX 'idx_Usage_count_name' ON 'Usage' ('count', 'name');

-- down
CREATE TABLE 'Tags_old' (
    'aliasName' TEXT DEFAULT NULL,
    'name' TEXT,
    'body' TEXT,
    'owner' TEXT,
    'args' TEXT DEFAULT NULL,
    'registered' INTEGER,
    'lastEdited' INTEGER,
    'type' INTEGER,
    PRIMARY KEY('name'),
    FOREIGN KEY('owner') REFERENCES Quotas('user')
) STRICT;

INSERT INTO Tags_old ('aliasName', 'name', 'body', 'owner', 'args', 'registered', 'lastEdited', 'type')
SELECT
    aliasName,
    name,
    body,
    owner,
    args,
    registered,
    lastEdited,
    CASE
        WHEN length(type) = 0 THEN 0
        ELSE (instr('0123456789ABCDEF', substr(hex(type), 1, 1)) - 1) * 16 +
            (instr('0123456789ABCDEF', substr(hex(type), 2, 1)) - 1)
    END
FROM Tags;

DROP TABLE Tags;
ALTER TABLE Tags_old RENAME TO Tags;

DROP INDEX IF EXISTS 'idx_Quotas_quota';
DROP INDEX IF EXISTS 'idx_Quotas_count';
DROP INDEX IF EXISTS 'idx_Usage_count_name';
