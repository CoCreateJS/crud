const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../../src/client/index.js'), 'utf8');
const implementation = source.slice(source.indexOf('const isBrowser'))
    .split(/if \(isBrowser\) \{\s+CoCreateCRUD\.syncListeners\(\);/)[0];

function client({ connected = true } = {}) {
    const sent = [], executed = [], ingested = [], listeners = new Map(), scopes = new Map();
    const db = {
        execute: async data => {
            executed.push(data);
            return { ...data, success: true, object: [{ uuid: 'local' }], filter: { index: 999 } };
        },
        ingest: async data => { ingested.push(data); }
    };
    const socket = {
        connected, organizationId: async () => 'org', userId: 'user',
        listen: (method, receive) => listeners.set(method, receive),
        send: async data => {
            sent.push(data);
            return { ...data, success: true, storage: data.storage ?? 'dev', database: data.database ?? 'app',
                object: [{ uuid: 'server' }], filter: { index: 25, count: 90 } };
        }
    };
    const crud = vm.runInNewContext(implementation.replace('import("@cocreate/db/client")', 'Promise.resolve({ init: () => db })') + '\nCoCreateCRUD', {
        db, CoCreateSocket: socket, console, ObjectId: () => 'local-id', uuid: () => 'local-uuid',
        getValueFromObject() {}, getAttributeNames() {}, setAttributeNames() {},
        window: { location: { hostname: 'dev.example' },
            localStorage: { getItem: key => scopes.get(key), setItem: (key, value) => scopes.set(key, value) } }
    });
    crud.syncListeners();
    return { crud, socket, sent, executed, ingested, listeners };
}

for (const storage of ['dev', 'production', 'indexeddb', undefined]) {
    test(`local execution and Socket keep the original page request for ${storage}`, async () => {
        const { crud, sent, executed, ingested } = client();
        const filter = { query: { score: { $gt: 10 } }, index: 24, limit: 24, loadMore: true };
        const result = await crud.send({ execute: 'db.object.read', storage, array: 'files', filter });
        assert.equal(sent[0].execute, 'db.object.read');
        assert.equal(sent[0].filter, filter);
        assert.equal(executed[0].filter, filter);
        assert.equal(result.filter.index, 25);
        assert.equal(result.filter.count, 90);
        assert.equal(ingested[0].object[0].uuid, 'server');
    });
}

test('offline writes return local results and queue the original mutation', async () => {
    const { crud, sent, executed } = client({ connected: false });
    const object = { uuid: 'id', $inc: { score: 1 } };
    const result = await crud.send({ execute: 'db.object.update', array: 'files', object });
    assert.equal(result.object[0].uuid, 'local');
    assert.equal(executed[0].object, object);
    assert.equal(sent[0].object, object);
});

test('local and remote creates share the same identity', async () => {
    const { crud, sent, executed } = client();
    await crud.send({ execute: 'db.object.create', array: 'files', object: { name: 'file' } });
    assert.equal(executed[0].object.uuid, 'localuuid');
    assert.equal(sent[0].object.uuid, executed[0].object.uuid);
    assert.equal(sent[0].object._id, executed[0].object._id);
});

test('server scope learned online applies to offline reads without changing transport', async () => {
    const { crud, socket, sent, executed } = client();
    const data = { execute: 'db.object.read', array: 'files', filter: { index: 24, limit: 24 } };
    await crud.send(data);
    socket.connected = false;
    const result = await crud.send(data);
    assert.equal(result.object[0].uuid, 'local');
    assert.equal(executed[1].storage, 'dev');
    assert.equal(sent[1].storage, undefined);
});

test('replica ingests successful Socket snapshots once and ignores failed responses', async () => {
    const { crud, ingested, listeners } = client();
    const data = { execute: 'db.object.update', success: true,
        organizationId: 'org', storage: 'dev', database: 'app', array: 'files',
        object: [{ uuid: 'id', name: 'committed' }] };
    listeners.get(data.execute)(data);
    await crud.sync(data);
    await crud.sync({ ...data, success: false });
    assert.equal(ingested.length, 1);
    assert.equal(ingested[0].object[0].name, 'committed');
});
