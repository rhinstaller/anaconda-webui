/*
 * Copyright (C) 2026 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import { _callClient } from "./helpers.js";

import { runStorageTask, StorageClient } from "./storage.js";

const INTERFACE_NAME = "org.fedoraproject.Anaconda.Modules.Storage.FCoE";
const OBJECT_PATH = "/org/fedoraproject/Anaconda/Modules/Storage/FCoE";

const callClient = (...args) => {
    return _callClient(StorageClient, OBJECT_PATH, INTERFACE_NAME, ...args);
};

/**
 * @returns {Promise}               Resolves true if the FCoE module is supported
 */
export const getIsSupported = () => {
    return callClient("IsSupported", []);
};

/**
 * Discover FCoE devices on the given network interface.
 *
 * @param {string} nic              Name of the network device
 * @param {boolean} dcb             Data Center Bridging awareness enabled
 * @param {boolean} autoVlan        Automatic VLAN discovery and setup enabled
 * @param {function} onSuccess      Called when the discovery succeeds
 * @param {function} onFail         Error handler
 */
export const runDiscover = async ({ autoVlan, dcb, nic, onFail, onSuccess }) => {
    try {
        const task = await callClient("DiscoverWithTask", [nic, dcb, autoVlan]);

        return runStorageTask({ onFail, onSuccess, task });
    } catch (error) {
        onFail(error);
    }
};
