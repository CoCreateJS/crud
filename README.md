# @cocreate/crud

Unified CoCreate CRUD package containing the client and server implementations. This package combines the existing `@cocreate/crud-client` and `@cocreate/crud-server` source trees while those packages remain available independently during migration.

## Entry points

```js
import { crudServer } from '@cocreate/crud';
import { crudClient } from '@cocreate/crud/client';
```

The package root resolves to the server implementation in Node and the client implementation in browsers. The source lives in `src/server` and `src/client`; matching tests live in `test/server` and `test/client`.

## Server

The server runtime resolves organization/hostname defaults and sends operations directly to CoCreateDB. Initialize it with the CoCreate server, then call `send()` with CRUD envelopes.

---

## Table of Contents

* [Features](#features)
* [Supported Database Engines](#supported-database-engines)
* [Installation](#installation)
* [Usage](#usage)
A high-performance, multi-tenant database orchestration and synchronization routing layer.

The server runtime accepts a standardized payload with organization, logical storage, database, and array scope. CoCreateDB executes it; the existing transports deliver results.

Summary
- Single, unified payload contract drives all operations (`execute` determines behavior).
- Operates in multi-tenant mode using `organizationId` to scope execution.
- Supports parallel write/read across multiple storage adapters via `storage` array.

Table of contents
- Features
- Installation
- Quick start (server initialization)
- Payload examples (common tasks)
- WebSocket & transport patterns
- Configuration & tips
- Contributing
- License

Features
- Unified object payload API for all CRUD operations.
- Multi-tenant isolation by `organizationId`.
- Parallel multi-storage execution when `storage` is an array.
- Pluggable drivers via dynamic `import()`.
- WebSocket integration for real-time actions and synchronization.

Installation
```bash
npm install @cocreate/crud
```

Quick start — initialize during server bootstrap
```javascript
import { crudServer } from '@cocreate/crud';
import CoCreateServer from '@cocreate/cluster';

const server = await CoCreateServer.start();
await crudServer.init(server);

// After init, you can call the router directly
await crudServer.send({
  organizationId: 'org1',
  execute: 'db.object.create',
  array: 'users',
  storage: 'mongodb',
  object: [{ name: 'Alice', email: 'alice@example.com' }]
});
```

Bootstrap storage configuration

`CoCreate.config.js` stores a single flat bootstrap connection:

```javascript
export default {
  storage: {
    name: 'platform-mongodb',
    provider: 'mongodb',
    connectionString: 'mongodb://host/platform'
  }
};
```

Startup uses `server.config.prompt()` to request a single valid JSON storage object
when storage is not configured. Include non-empty `name` and `provider` strings
and the credential fields required by the driver. For example:
`{"name":"primary","provider":"mongodb","connectionString":"mongodb://host/platform"}`.
Credential field names and nested credential objects are preserved as supplied;
the driver validates its connection requirements. Valid prompt input is parsed
before it is saved as the global `storage` object. Existing local, global, or
environment configuration is used without prompting. Storage is selected as one
complete object; local and global credential fields are not merged. Omit local
`storage` to inherit the global object. The environment carries the object as
JSON for child processes.

Bootstrap storage and named `apis` storage records are passed unchanged to the
driver as `storageConfig`. Bootstrap arrays and maps keyed by connection name are
not supported. Omit a CRUD request's `storage` to use the bootstrap connection,
or specify its exact name. Other names resolve enabled storage records from
`apis` using the bootstrap connection.

Core payload contract
- `execute` (String) — dot-notated action identifier, e.g. `db.object.create`, `db.object.read`, `db.object.update`, `array.list`.
- `organizationId` (String) — tenant identifier (required for multi-tenant deployments).
- `array` (String) — logical collection/table name.
- `storage` (String | Array<String>) — named storage adapter(s) to target. When an array is supplied, the same payload runs in parallel against each matching driver.
- `object` (Array<Object>) — document(s) for create/update/delete operations.
- `filter` (Object) — optional query, paging, sort and projection controls.

Examples — common operations

Create
```javascript
await crudServer.send({
  execute: 'db.object.create',
  organizationId: 'org1',
  array: 'posts',
  storage: 'mongodb',
  object: [{ title: 'Hello', body: 'World' }]
});
```

Read (with filter)
```javascript
const res = await crudServer.send({
  execute: 'db.object.read',
  organizationId: 'org1',
  array: 'users',
  filter: { query: { email: 'alice@example.com' }, limit: 1 }
});
```

Update (parallel to two storages)
```javascript
await crudServer.send({
  execute: 'db.object.update',
  organizationId: 'org1',
  array: 'users',
  storage: ['mongodb','pgsql-backup'],
  object: [{ _id: 'abc123', active: true }]
});
```

Delete
```javascript
await crudServer.send({
  execute: 'db.object.delete',
  organizationId: 'org1',
  array: 'sessions',
  object: [{ _id: 'session_xyz' }]
});
```

WebSocket / transport patterns
- The browser CRUD client uses the CoCreateDB replica for local execution and sends the original transaction over Socket. Connected callers receive the server result. Offline callers can read the local replica or apply writes while Socket queues delivery. Successful server envelopes are ingested into the replica. Client `storage` and `database` are logical scope names.
- On the server, socket messages map directly into the same `crudServer.send(payload)` contract. This keeps the client and server API identical and stateless.

`await crudServer.send(payload)` returns the processed storage response independently of message delivery. Delivery failures are reported without retrying the operation or leaving its promise pending.

Each socket request keeps the authenticated connection's organization ID through authorization, DB resolution, and response delivery. Private application queries, including credential lookups, omit client destinations, broadcast flags, and the outer request UUID. The application's final response retains those reply fields.

Example: sending an AI prompt to a Copilot plugin (convention)
```javascript
// client: send via crud.socket.send
await crud.socket.send({
  execute: 'copilot.chat',
  copilot: {
    prompt: 'Generate a hero section',
    organizationId: 'org1',
    userId: 'u1'
  }
});

// server plugin receives payload and routes to AI engine
// plugin will read payload.copilot and persist history using server.crud
```

Configuration & tips
- Ensure `organizationId` is supplied for multi-tenant routing.
- `storage` and `database` are logical DB namespace selectors. DB applies host-based defaults when needed; Array is passed through unchanged.
- Bootstrap values are loaded through `server.config.prompt()`. Local configuration under `crud` is then merged over the bootstrap values, followed by scoped platform `configs` records with `type: "crud"`. Database configuration has the highest precedence.
- For long-running operations or streaming transports (AI sessions), implement plugin-level session tracking and persist conversation history via `server.crud` on the server side.

Contributing
Contributions are welcome. See CONTRIBUTING.md in the repo for guidance and tests.

License
This software is dual-licensed under AGPLv3 and a commercial license. See the repository LICENSE file for details.

## CoCreateDB integration

Cluster initializes CoCreateDB with the server object. CoCreateDB owns directory
configuration and attaches its instance as `server.db`. CRUD forwards each request
with its supplied `organizationId`; DB resolves that organization through the
platform context and executes in the tenant context. CRUD does not rewrite the
organization ID, resolve a directory, construct a database, or route through
storage providers. CRUD response delivery and mutation events remain in place.

CoCreateDB prompts for `db.directory` when no directory is configured; a blank
answer uses the current working directory. `COCREATE_DB_DIRECTORY` can override
the configured path. Optional `db.persistence` is passed to CoCreateDB's
persistence adapter; without it, data is persisted locally in the configured
directory. The selected DB must contain the organization, configuration, and
authorization records needed by the applications; records are not copied
automatically.


The CLI can initialize a local CoCreateDB instance directly, then pass that
instance to CRUD. Server CRUD requires an initialized `server.db` service.

### CoCreateDB update results

The DB returns complete records under the target root and may also return
accepted mutations under `$update`. The browser replica ingests the complete
records. Outgoing Socket requests carry the original update intent.

### Direct DB hierarchy routing

CRUD requires an initialized `server.db` instance, or a DB service passed by a
standalone caller. The main dispatch calls `db.send()` after organization and
host routing. CRUD does not resolve a directory, construct a DB, or import its
provider/driver helpers. Their source files remain available for later work.

The request `organizationId` remains the tenant scope throughout DB resolution,
execution, and response delivery. DB applies host-based namespace defaults and
production/app defaults. Storage is a logical DB hierarchy name, never a provider
selector. Array is forwarded unchanged. Internal organization lookups use the
platform context to resolve tenant records, then initialize the tenant context.
