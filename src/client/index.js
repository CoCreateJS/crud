/********************************************************************************
 * Copyright (C) 2023 CoCreate and Contributors.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Affero General Public License as published
 * by the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License
 * along with this program. If not, see <https://www.gnu.org/licenses/>.
 ********************************************************************************/

/**
 * Commercial Licensing Information:
 * For commercial use of this software without the copyleft provisions of the AGPLv3,
 * you must obtain a commercial license from CoCreate LLC.
 * For details, visit <https://CoCreateJS.com/licenses/> or contact us at sales@CoCreateJS.com.
 */

import { SocketClient as CoCreateSocket } from "@cocreate/socket";
import {
    ObjectId,
    getValueFromObject,
    getAttributeNames,
    setAttributeNames,
    uuid
} from "@cocreate/utils";

const isBrowser = typeof window !== "undefined";
let replica;
const ingested = new WeakMap();

function getReplica() {
    if (!isBrowser) return;
    return replica ??= import("@cocreate/db/client")
        .then(({ init }) => init())
        .catch(error => {
            console.warn("[@cocreate/crud/client] Browser DB is unavailable.", error);
        });
}

function scopeKey(data) {
    return "CoCreateDB.scope:" + JSON.stringify([
        data.organization_id, data.host ?? window.location.hostname, data.storage, data.database
    ]);
}

function localScope(data) {
    let scope;
    try { scope = JSON.parse(window.localStorage.getItem(scopeKey(data))); } catch {}
    return {
        ...data,
        storage: data.storage ?? scope?.storage ?? "production",
        database: data.database ?? scope?.database ?? "app"
    };
}

function rememberScope(request, response) {
    if (response?.success !== true || !response.storage || !response.database) return;
    try {
        window.localStorage.setItem(scopeKey(request), JSON.stringify({
            storage: response.storage, database: response.database
        }));
    } catch {}
}

const dbMethod = /^(?:db\.)?([^.]+)\.(create|read|update|delete)$/;

const CoCreateCRUD = {
    /**
     *
 * @public
 * @environment client
 * @environment server
 */
    socket: CoCreateSocket,
    /**
     *
 * @public
 * @environment client
 * @environment server
 */
    database: "",
    /**
     * Performs a crud action using the define method.
     *
     * @see https://CoCreateJS.com/docs/objects.html#send
     * @param {Object} data - Configuration and parameters payload
     * @param {Object} [options] - Local request options
     * @param {boolean} [options.cache=true] - Allow offline reads from the browser replica
     * @return {Promise} The data read from the defined db's. Errors are logged and can be found in the data object
 * @private
 * @environment client
 * @environment server
 */
    send: async function (data, options = {}) {
        if (!data) return null;
        if (!data.method) return data;

        const payload = { ...data, timeStamp: data.timeStamp ?? new Date().toISOString() };
        payload.organization_id ||= await this.socket.organization_id();
        payload.user_id ||= await this.socket.user_id;
        if (!payload.database && this.database) payload.database = this.database;

        const [, root, operation] = dbMethod.exec(payload.method) ?? [];
        const db = root && await getReplica();
        if (db && operation === "create" && payload[root] !== undefined) {
            const identify = value => value && typeof value === "object"
                ? { ...value, uuid: value.uuid ?? uuid().replaceAll("-", ""),
                    ...(root === "object" && value._id == null ? { _id: ObjectId().toString() } : {}) }
                : value;
            payload[root] = Array.isArray(payload[root]) ? payload[root].map(identify) : identify(payload[root]);
        }

        const offline = db && !this.socket.connected;
        const local = db && (operation !== "read" || options.cache !== false)
            ? await db.execute(localScope(payload))
            : undefined;
        const method = payload.method.startsWith("db.") ? payload.method : `db.${payload.method}`;
        const response = this.socket.send({ ...payload, method }).then(async result => {
            if (db) {
                rememberScope(payload, result);
                await this.sync(result);
            }
            return result;
        });
        if (offline && local) {
            response.catch(error => console.warn("[@cocreate/crud/client] Queued DB request failed.", error));
            return local;
        }
        return await response;
    },

    listen: function (method, callback) {
        this.socket.listen(method, callback);
    },

    syncListeners: function () {
        for (const root of ["storage", "database", "array", "index", "object"]) {
            for (const operation of ["create", "read", "update", "delete"]) {
                const receive = data => { void this.sync(data); };
                this.listen(`db.${root}.${operation}`, receive);
                this.listen(`${root}.${operation}`, receive);
            }
        }
    },

    sync: async function (data) {
        if (!isBrowser || data?.success !== true || !dbMethod.test(data.method)) return;
        let task = ingested.get(data);
        if (!task) {
            task = getReplica().then(db => db?.ingest(localScope(data)));
            ingested.set(data, task);
        }
        return await task;
    },

    ObjectId,
    getValueFromObject,
    getAttributeNames,
    setAttributeNames
};

if (isBrowser) {
    CoCreateCRUD.syncListeners();
    let attributes = {
        // attribute | variable
        host: "host",
        organization_id: "organization_id",
        apikey: "apikey",
        storage: "storage",
        database: "database",
        array: "array",
        object: "object",
        key: "key",
        updateName: "updateName",
        index: "index",
        crud: "isCrud",
        crdt: "isCrdt",
        realtime: "isRealtime",
        save: "isSave",
        update: "isUpdate",
        delete: "isDelete",
        upsert: "isUpsert",
        read: "isRead",
        listen: "isListen",
        broadcast: "broadcast",
        "broadcast-sender": "broadcastSender",
        "broadcast-client": "broadcastClient",
        namespace: "namespace",
        room: "room"
    };

    if (!window.CoCreateConfig) window.CoCreateConfig = { attributes };
    else if (!window.CoCreateConfig.attributes)
        window.CoCreateConfig.attributes = attributes;
    else setAttributeNames(attributes, false);
}

export { CoCreateCRUD as crudClient };
export default CoCreateCRUD;

/**
 * A high-performance, multi-tenant CRUD client for CoCreate. Execute create, read, update, delete, and real-time synchronization operations against one or multiple storage providers using a unified API. Supports parallel persistence across databases such as MongoDB, SQLite, PostgreSQL, and other CoCreate storage adapters.
 *
 * @module @cocreate/crud/client
 * @environment client
 * @environment server
 */
