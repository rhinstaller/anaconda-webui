/*
 * Copyright (C) 2026 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import { _callClient } from "./helpers.js";

import { runStorageTask, StorageClient } from "./storage.js";

const INTERFACE_NAME = "org.fedoraproject.Anaconda.Modules.Storage.zFCP";
const OBJECT_PATH = "/org/fedoraproject/Anaconda/Modules/Storage/zFCP";

const callClient = (...args) => {
    return _callClient(StorageClient, OBJECT_PATH, INTERFACE_NAME, ...args);
};

/**
 * @returns {Promise}               Resolves true if the zFCP module is supported
 */
export const getIsSupported = () => {
    return callClient("IsSupported", []);
};

/**
 * Discover a zFCP device.
 *
 * The device number is enough for adapters in NPIV mode with automatic LUN
 * scanning enabled. Otherwise the WWPN and the LUN have to be provided too.
 *
 * @param {string} deviceNumber     The FCP device number (eg. "0.0.fc00")
 * @param {string} wwpn             The worldwide port name
 * @param {string} lun              The FCP LUN number
 * @param {function} onSuccess      Called when the discovery succeeds
 * @param {function} onFail         Error handler
 */
export const runDiscover = async ({ deviceNumber, lun, onFail, onSuccess, wwpn }) => {
    const args = [
        deviceNumber,
        wwpn,
        lun,
    ];
    try {
        const task = await callClient("DiscoverWithTask", args);

        return runStorageTask({ onFail, onSuccess, task });
    } catch (error) {
        onFail(error);
    }
};
