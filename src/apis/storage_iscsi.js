/*
 * Copyright (C) 2026 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import cockpit from "cockpit";

import { _callClient, _getProperty, _setProperty, objectToDbus } from "./helpers.js";

import { runStorageTask, runStorageTaskAsync, StorageClient } from "./storage.js";

const INTERFACE_NAME = "org.fedoraproject.Anaconda.Modules.Storage.iSCSI";
const OBJECT_PATH = "/org/fedoraproject/Anaconda/Modules/Storage/iSCSI";

const callClient = (...args) => {
    return _callClient(StorageClient, OBJECT_PATH, INTERFACE_NAME, ...args);
};
const getProperty = (...args) => {
    return _getProperty(StorageClient, OBJECT_PATH, INTERFACE_NAME, ...args);
};
const setProperty = (...args) => {
    return _setProperty(StorageClient, OBJECT_PATH, INTERFACE_NAME, ...args);
};

/**
 * @returns {Promise}               Resolves true if the iSCSI module is supported
 */
export const getIsSupported = () => {
    return callClient("IsSupported", []);
};

/**
 * @returns {Promise}               Resolves true if the initiator name can be set
 */
export const getCanSetInitiator = () => {
    return callClient("CanSetInitiator", []);
};

/**
 * @returns {Promise}               Resolves the iSCSI initiator name
 */
export const getInitiator = () => {
    return getProperty("Initiator");
};

/**
 * @param {string} initiator        iSCSI initiator name
 */
export const setInitiator = ({ initiator }) => {
    return setProperty("Initiator", cockpit.variant("s", initiator));
};

/**
 * Discover iSCSI nodes on a portal.
 *
 * On success the callback receives a list of discovered node structures. Each
 * node must be passed back unchanged to runLogin, as the backend matches it
 * against the nodes discovered on the same portal.
 *
 * @param {object} portal           The portal information (ip-address, port)
 * @param {object} credentials      The iSCSI credentials (username, password, ...)
 * @param {string} interfacesMode   IscsiInterfacesMode value (default: "default")
 * @param {function} onSuccess      Called with the array of discovered nodes
 * @param {function} onFail         Error handler
 */
export const runDiscover = async ({ credentials, interfacesMode = "default", onFail, onSuccess, portal }) => {
    const args = [
        objectToDbus(portal),
        objectToDbus(credentials),
        interfacesMode,
    ];
    try {
        const task = await callClient("DiscoverWithTask", args);

        await runStorageTaskAsync({
            onSuccess: async () => {
                const taskProxy = new StorageClient().client.proxy(
                    "org.fedoraproject.Anaconda.Task",
                    task
                );
                const result = await taskProxy.GetResult();
                return onSuccess(result.v);
            },
            task,
        });
    } catch (error) {
        onFail(error);
    }
};

/**
 * Login into an iSCSI node discovered on a portal.
 *
 * @param {object} portal           The portal information (must match discovery)
 * @param {object} credentials      The iSCSI credentials (username, password, ...)
 * @param {object} node             A node structure returned by runDiscover
 * @param {function} onSuccess      Called when the login succeeds
 * @param {function} onFail         Error handler
 */
export const runLogin = async ({ credentials, node, onFail, onSuccess, portal }) => {
    const args = [
        objectToDbus(portal),
        objectToDbus(credentials),
        objectToDbus(node),
    ];
    try {
        const task = await callClient("LoginWithTask", args);

        return runStorageTask({ onFail, onSuccess, task });
    } catch (error) {
        onFail(error);
    }
};
