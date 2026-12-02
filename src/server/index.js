/********************************************************************************
 * Copyright (C) 2026 CoCreate and Contributors.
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
 *
 ********************************************************************************/

import Config from '@cocreate/config';
import { EventEmitter } from 'node:events';
import { dotNotationToObject } from "@cocreate/utils";

let server = null;
let db = null;
/**
 *
 * @public
 * @environment server
 */
let config = null;
let initialized = false;
let crudServer = null;

function sendToServer(data) {
    try {
        return Promise.resolve(server.send({ ...data })).catch(error => {
            console.error('[@cocreate/crud/server] Response delivery failed:', error);
        });
    } catch (error) {
        console.error('[@cocreate/crud/server] Response delivery failed:', error);
    }
}

/**
 * Merges module configuration and scoped platform database overrides over the
 * bootstrap configuration loaded by Config.prompt().
 * @public
 * @environment server
 */
export async function loadCrudConfig() {
    const systemConfig = Config.get('crud');
    const databaseConfig = await Config.query({
        type: 'crud',
        organization_id: config.organization_id,
        server: server?.host,
        cluster: server?.cluster_id
    }, crudServer);

    if (systemConfig) dotNotationToObject(systemConfig, config);
    if (databaseConfig) dotNotationToObject(databaseConfig, config);
    return config;
}


/**
 * Initializes the CrudServer module and loads its configuration.
 * The DB service is bound before organization/configuration reads begin.
 *
 * @param {Object} Server - CoCreateServer instance context
 * @param {Object} [options.config] - Supplied bootstrap configuration for noninteractive callers
 * @returns {Promise<Object>} Initialized CrudServer module API instance
 * @public
 * @environment server
 */
export async function init(Server, options = {}) {
    if (initialized) return crudServer;
    initialized = true;

    server = Server || Object.assign(new EventEmitter(), { send: async data => data });

    config = options.config ? { ...options.config } : await Config.prompt({
        'organization_id': { prompt: 'Enter your organization_id: ' },
        'host': { prompt: 'Enter your host: ' }
    });
    config.organization_id = server.uuid ?? config.uuid ?? config.organization_id;
    if (!config.organization_id) throw new Error('Missing bootstrap organization UUID.');

    db = server.db ?? options.db;
    if (!db || typeof db.execute !== 'function')
        throw new Error('CoCreateDB must be initialized on the server or passed to CrudServer.');

    crudServer = { config, send, getOrganization };
    // Logging can issue CRUD while the initial DB preload/config read is pending.
    if (server) server.crud = crudServer;

    await loadCrudConfig();

    return crudServer;
}

async function getOrganization(selector) {
    try { return await db.organizations.get(selector); }
    catch (error) { return { serverOrganization: false, error: error.message }; }
}

/**
 * Main CRUD payload dispatcher.
 * Forwards each request to CoCreateDB, which owns organization resolution.
 *
 * @param {Object} data - Request query payload
 * @returns {Promise<Object>} Processed response payload
 * @public
 * @environment server
 */
async function send(data) {
    try {
        if (!config || (!data.organization_id && !data.host)) {
            data.error = config ? 'Missing an organization_id or host' : 'CRUD server configuration is unavailable';
            return data;
        }

        data = await db.execute(data);

        sendToServer(data);
        return data;
    } catch (error) {
        if (typeof errorHandler === 'function') {
            errorHandler(data, error);
        } else {
            data.error = error.message || error;
        }
        sendToServer(data);
        return data;
    }
}

const serverModule = {
    init,
    config,
    send,
    getOrganization
};

export { serverModule as crudServer };
export default serverModule;

/**
 * High-performance, multi-tenant server-side CRUD orchestration engine supporting parallel multi-database writing, real-time sync, and tenant-isolated data routing across 20+ database engines.
 *
 * @module @cocreate/crud/server
 * @environment server
 */
