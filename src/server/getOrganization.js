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
 ********************************************************************************/


export class GetOrganization {
    constructor() {
        this.crud = null;
        this.organizations = {};
        this.hosts = {};

        // Hook into global organization teardown event to cleanup cache
        process.on('orgDisconnected', (organizationId, details = {}) => {
            delete this.organizations[organizationId];
            for (const host in this.hosts) {
                if (
                    this.hosts[host] === organizationId ||
                    String(this.hosts[host]?.uuid) === String(organizationId)
                ) {
                    delete this.hosts[host];
                }
            }
        });
    }

    /**
     * Binds the crudServer instance context.
     * @param {Object} crud - CrudServer context instance.
     * @returns {Function} Bound getOrganization function.
     */
    init(crud) {
        this.crud = crud;
        return (data) => this.getOrganization(data);
    }

    /**
     * Local cached tenant configuration analyzer.
     * @param {Object} data - Request payload containing host or organizationId
     * @returns {Promise<Object>} Organization context or error
     */
    async getOrganization(data) {
        if (!data) {
            return { serverOrganization: false, error: 'No request payload provided' };
        }

        if (data.host) {
            if (!this.hosts[data.host]) {
                this.hosts[data.host] = this.getOrg({
                    ...data,
                    organizationId: undefined
                });
            }

            const hostOrganization = await this.hosts[data.host];
            if (
                !data.organizationId ||
                String(data.organizationId) === String(hostOrganization?.uuid)
            ) {
                return hostOrganization;
            }
        }

        if (data.organizationId) {
            if (!this.organizations[data.organizationId]) {
                this.organizations[data.organizationId] = this.getOrg({
                    ...data,
                    host: undefined
                });
            }
            return await this.organizations[data.organizationId];
        }

        return { serverOrganization: false, error: 'An organization could not be found' };
    }

    /**
     * Database-level organization retriever.
     */
    async getOrg(data) {
        const crud = this.crud;
        const config = typeof crud?.getConfig === 'function'
            ? crud.getConfig()
            : (crud?.config || null);

        if (!config) {
            return { serverOrganization: false, error: 'Server configuration not initialized' };
        }

        let query = {
            execute: 'db.object.read',
            storage: 'production',
            database: 'app',
            array: 'organizations',
            host: null,
            organizationId: config.organizationId
        };


        if (data.organizationId) {
            query.object = [{ uuid: data.organizationId }];
        } else if (data.host) {
            query.filter = {
                query: { host: { $elemMatch: { name: { $in: [data.host] } } } },
                limit: 1
            };
        } else {
            return { serverOrganization: false, error: 'An organization could not be found' };
        }

        if (!this.organizations[query.organizationId] && query.organizationId === config.organizationId) {
            this.organizations[query.organizationId] = { ...config, isConfig: true };
        }

        let sendFn = typeof crud?.send === 'function' ? crud.send.bind(crud) : null;
        if (!sendFn) {
            return { serverOrganization: false, error: 'Send method not available on CRUD instance' };
        }

        const organization = await sendFn(query);
        if (organization?.error || organization?.success === false) {
            return { serverOrganization: false, error: organization.error || 'Unable to read the platform organization' };
        }

        let platformOrganization = organization?.object?.[0];
        if (!platformOrganization && data.organizationId === config.organizationId) {
            // The configured organization can bootstrap itself through local CRUD
            // before its organization/key records have been created.
            platformOrganization = { ...config, uuid: config.organizationId, organizationId: config.organizationId };
        }
        if (platformOrganization) {
            const organizationId = platformOrganization.uuid;
            // The nested tenant read needs this connection context before the
            // tenant has an organization record of its own.
            this.organizations[organizationId] = platformOrganization;

            let tenant;
            try {
                tenant = await sendFn({
                    execute: 'db.object.read',
                    storage: 'production',
                    database: 'app',
                    organizationId: organizationId,
                    array: 'organizations',
                    host: null,
                    object: [{ uuid: organizationId }]
                });
            } catch (error) {
                delete this.organizations[organizationId];
                throw error;
            }

            if (!tenant || tenant.error || tenant.success === false) {
                const failure = {
                    serverOrganization: false,
                    error: tenant?.error || 'Unable to read the tenant organization'
                };
                this.organizations[organizationId] = failure;
                if (data.host) this.hosts[data.host] = failure;
                return failure;
            }

            // Tenant fields override the platform profile; absent fields,
            // including bootstrapStorage, continue to come from the platform.
            const resolvedOrganization = tenant.object?.[0]
                ? { ...platformOrganization, ...tenant.object[0] }
                : platformOrganization;
            this.organizations[organizationId] = resolvedOrganization;
            if (data.host) this.hosts[data.host] = resolvedOrganization;
            return resolvedOrganization;
        }
        return { serverOrganization: false, error: 'An organization could not be found' };
    }
}

const getOrganizationInstance = new GetOrganization();
export default getOrganizationInstance;
