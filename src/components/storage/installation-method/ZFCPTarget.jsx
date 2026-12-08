/*
 * Copyright (C) 2026 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import cockpit from "cockpit";

import React, { useEffect, useState } from "react";
import { Button } from "@patternfly/react-core/dist/esm/components/Button/index.js";
import { DropdownItem } from "@patternfly/react-core/dist/esm/components/Dropdown/index.js";
import { Form, FormGroup } from "@patternfly/react-core/dist/esm/components/Form/index.js";
import { HelperText, HelperTextItem } from "@patternfly/react-core/dist/esm/components/HelperText/index.js";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalVariant } from "@patternfly/react-core/dist/esm/components/Modal/index.js";
import { TextInput } from "@patternfly/react-core/dist/esm/components/TextInput/index.js";

import { getIsSupported, runDiscover } from "../../../apis/storage_zfcp.js";

import { rescanDevices } from "../../../helpers/storage.js";

import { ModalError } from "cockpit-components-inline-notification.jsx";

const _ = cockpit.gettext;
const idPrefix = "add-zfcp-device-dialog";

export const AddZFCPTarget = ({ onOpen }) => {
    const [isSupported, setIsSupported] = useState(false);

    useEffect(() => {
        getIsSupported().then(setIsSupported, () => setIsSupported(false));
    }, []);

    return (
        <DropdownItem
          id={idPrefix + "-button"}
          isDisabled={!isSupported}
          onClick={onOpen}
          value="zfcp"
        >
            {_("Add zFCP device")}
        </DropdownItem>
    );
};

export const AddZFCPDeviceModal = ({ dispatch, onClose }) => {
    const [deviceNumber, setDeviceNumber] = useState("");
    const [error, setError] = useState(null);
    const [isInProgress, setIsInProgress] = useState(false);
    const [lun, setLun] = useState("");
    const [wwpn, setWwpn] = useState("");

    const onDiscover = () => {
        setError(null);
        setIsInProgress(true);

        return runDiscover({
            deviceNumber: deviceNumber.trim(),
            lun: lun.trim(),
            onFail: exc => {
                setIsInProgress(false);
                setError(exc);
            },
            onSuccess: () => {
                return rescanDevices({
                    dispatch,
                    onFail: exc => {
                        setIsInProgress(false);
                        setError(exc);
                    },
                    onSuccess: () => {
                        setIsInProgress(false);
                        onClose();
                    },
                });
            },
            wwpn: wwpn.trim(),
        });
    };

    return (
        <Modal
          id={idPrefix + "-modal"}
          isOpen
          onClose={isInProgress ? undefined : onClose}
          position="top"
          variant={ModalVariant.medium}
        >
            <ModalHeader title={_("Add zFCP device")} />
            <ModalBody>
                <HelperText id={idPrefix + "-description"}>
                    <HelperTextItem>
                        {_("To use zFCP-attached SCSI disks, you must provide the FCP device number. Storage WWPN and FCP LUN are necessary if the zFCP adapter is not configured in NPIV mode or when automatic LUN scanning is disabled via a kernel module parameter.")}
                    </HelperTextItem>
                </HelperText>
                <Form isHorizontal>
                    {error && <ModalError dialogError={error.message} id={idPrefix + "-error"} />}
                    <FormGroup fieldId={idPrefix + "-device-number"} label={_("Device number")}>
                        <TextInput
                          id={idPrefix + "-device-number"}
                          isDisabled={isInProgress}
                          onChange={(_event, value) => setDeviceNumber(value)}
                          value={deviceNumber}
                        />
                    </FormGroup>
                    <FormGroup fieldId={idPrefix + "-wwpn"} label={_("WWPN")}>
                        <TextInput
                          id={idPrefix + "-wwpn"}
                          isDisabled={isInProgress}
                          onChange={(_event, value) => setWwpn(value)}
                          value={wwpn}
                        />
                    </FormGroup>
                    <FormGroup fieldId={idPrefix + "-lun"} label={_("LUN")}>
                        <TextInput
                          id={idPrefix + "-lun"}
                          isDisabled={isInProgress}
                          onChange={(_event, value) => setLun(value)}
                          value={lun}
                        />
                    </FormGroup>
                </Form>
            </ModalBody>
            <ModalFooter>
                <Button
                  id={idPrefix + "-discover"}
                  isDisabled={isInProgress}
                  isLoading={isInProgress}
                  onClick={onDiscover}
                >
                    {_("Start discovery")}
                </Button>
                <Button
                  id={idPrefix + "-cancel"}
                  isDisabled={isInProgress}
                  onClick={onClose}
                  variant="link"
                >
                    {_("Cancel")}
                </Button>
            </ModalFooter>
        </Modal>
    );
};
