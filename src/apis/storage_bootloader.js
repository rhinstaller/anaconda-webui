/*
 * Copyright (C) 2023 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import cockpit from "cockpit";

import { warn } from "../helpers/log.js";
import { _callClient, _getProperty, _setProperty } from "./helpers.js";

import { StorageClient } from "./storage.js";

const INTERFACE_NAME = "org.fedoraproject.Anaconda.Modules.Storage.Bootloader";
const OBJECT_PATH = "/org/fedoraproject/Anaconda/Modules/Storage/Bootloader";
const BOOTLOADER_ENABLED = 1;
const BOOTLOADER_LOOKUP_TIMEOUT_MS = 5000;

const callClient = (...args) => {
    return _callClient(StorageClient, OBJECT_PATH, INTERFACE_NAME, ...args);
};

const getProperty = (...args) => {
    return _getProperty(StorageClient, OBJECT_PATH, INTERFACE_NAME, ...args);
};

const setProperty = (...args) => {
    return _setProperty(StorageClient, OBJECT_PATH, INTERFACE_NAME, ...args);
};

export const getBootloaderDrive = () => {
    return getProperty("Drive");
};

/**
 * @param {string} drive     A drive name
 */
export const setBootloaderDrive = ({ drive }) => {
    return setProperty("Drive", cockpit.variant("s", drive));
};

export const getSelectableBootloaderTypes = () => {
    return callClient("GetSelectableTypes", [], { timeout: BOOTLOADER_LOOKUP_TIMEOUT_MS }).catch(error => {
        // Older Anaconda backends do not offer interactive boot loader selection.
        if (error.name !== "org.freedesktop.DBus.Error.UnknownMethod") {
            warn("Could not query selectable boot loaders:", error);
        }
        return [];
    });
};

export const getBootloaderSelection = async () => {
    const [current, mode] = await Promise.all([callClient("GetDefaultType", []), getProperty("BootloaderMode")]);
    return { current, enabled: mode === BOOTLOADER_ENABLED };
};

export const setBootloaderType = ({ type }) => callClient("SetDefaultType", [type]);
