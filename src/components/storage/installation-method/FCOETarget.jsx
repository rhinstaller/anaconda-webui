/*
 * Copyright (C) 2026 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import cockpit from "cockpit";

import React, { useEffect, useState } from "react";
import { Button } from "@patternfly/react-core/dist/esm/components/Button/index.js";
import { Checkbox } from "@patternfly/react-core/dist/esm/components/Checkbox/index.js";
import { DropdownItem } from "@patternfly/react-core/dist/esm/components/Dropdown/index.js";
import { Form, FormGroup } from "@patternfly/react-core/dist/esm/components/Form/index.js";
import { MenuToggle } from "@patternfly/react-core/dist/esm/components/MenuToggle/index.js";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalVariant } from "@patternfly/react-core/dist/esm/components/Modal/index.js";
import { Select, SelectList, SelectOption } from "@patternfly/react-core/dist/esm/components/Select/index.js";

import { getSupportedDevices } from "../../../apis/network.js";
import { getIsSupported, runDiscover } from "../../../apis/storage_fcoe.js";

import { objectsFromDbus } from "../../../apis/helpers.js";
import { findNewDevices } from "../../../helpers/storage.js";

import { ModalError } from "cockpit-components-inline-notification.jsx";

const _ = cockpit.gettext;
const idPrefix = "add-fcoe-target-dialog";

// NM.DeviceType.ETHERNET
const DEVICE_TYPE_ETHERNET = 1;

const SelectField = ({ id, isDisabled, label, onChange, options, value }) => {
    const [isOpen, setIsOpen] = useState(false);
    const selected = options.find(option => option.id === value);

    return (
        <FormGroup label={label} fieldId={`${id}-toggle`}>
            <Select
              id={id}
              isOpen={isOpen}
              isDisabled={isDisabled}
              selected={value}
              onSelect={(_ev, selected) => { onChange(selected); setIsOpen(false) }}
              onOpenChange={setIsOpen}
              toggle={toggleRef => (
                  <MenuToggle
                    ref={toggleRef}
                    id={`${id}-toggle`}
                    isDisabled={isDisabled}
                    isExpanded={isOpen}
                    isFullWidth
                    onClick={() => setIsOpen(!isOpen)}
                  >
                      {selected?.title}
                  </MenuToggle>
              )}
            >
                <SelectList>
                    {options.map(({ id: optionId, title }) => (
                        <SelectOption
                          key={optionId}
                          id={`${id}-${optionId}`}
                          value={optionId}
                        >
                            {title}
                        </SelectOption>
                    ))}
                </SelectList>
            </Select>
        </FormGroup>
    );
};

export const AddFCOETarget = ({ onOpen }) => {
    const [isSupported, setIsSupported] = useState(false);

    useEffect(() => {
        getIsSupported().then(setIsSupported, () => setIsSupported(false));
    }, []);

    return (
        <DropdownItem
          id={idPrefix + "-button"}
          isDisabled={!isSupported}
          onClick={onOpen}
          value="fcoe"
        >
            {_("Add FCoE target")}
        </DropdownItem>
    );
};

export const DiscoverFCOETargetModal = ({ dispatch, onClose }) => {
    const [autoVlan, setAutoVlan] = useState(true);
    const [dcb, setDcb] = useState(false);
    const [devices, setDevices] = useState([]);
    const [isInProgress, setIsInProgress] = useState(false);
    const [error, setError] = useState(null);
    const [nic, setNic] = useState("");

    useEffect(() => {
        getSupportedDevices()
                .then(result => {
                    const ethernetDevices = objectsFromDbus(result)
                            .filter(device => device["device-type"] === DEVICE_TYPE_ETHERNET)
                            .map(device => ({
                                id: device["device-name"],
                                title: `${device["device-name"]} - ${device["hw-address"]}`,
                            }));
                    setDevices(ethernetDevices);
                    setNic(ethernetDevices[0]?.id ?? "");
                })
                .catch(exc => setError(exc));
    }, []);

    const onDiscover = () => {
        setError(null);
        setIsInProgress(true);
        runDiscover({
            autoVlan,
            dcb,
            nic,
            onFail: exc => {
                setIsInProgress(false);
                setError(exc);
            },
            onSuccess: () => {
                // Unlike doing the complete storage reset, finding the devices
                // just updates the live storage model (as in the GTK frontend).
                return findNewDevices({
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
        });
    };

    return (
        <Modal
          id={idPrefix + "-discover-modal"}
          isOpen
          onClose={isInProgress ? undefined : onClose}
          position="top"
          variant={ModalVariant.small}
        >
            <ModalHeader title={_("Add FCoE target")} />
            <ModalBody>
                <Form isHorizontal>
                    {error && <ModalError dialogError={error.message} id={idPrefix + "-error"} />}
                    <p>{_("Please select the network interface which is connected to your FCoE switch.")}</p>
                    <SelectField
                      id={idPrefix + "-nic"}
                      isDisabled={isInProgress || devices.length === 0}
                      label={_("Network interface")}
                      onChange={setNic}
                      options={devices}
                      value={nic}
                    />
                    <Checkbox
                      id={idPrefix + "-dcb"}
                      isChecked={dcb}
                      isDisabled={isInProgress}
                      label={_("Use DCB")}
                      onChange={(_event, checked) => setDcb(checked)}
                    />
                    <Checkbox
                      id={idPrefix + "-auto-vlan"}
                      isChecked={autoVlan}
                      isDisabled={isInProgress}
                      label={_("Use auto VLAN")}
                      onChange={(_event, checked) => setAutoVlan(checked)}
                    />
                </Form>
            </ModalBody>
            <ModalFooter>
                <Button
                  id={idPrefix + "-discover"}
                  isDisabled={isInProgress || !nic}
                  isLoading={isInProgress}
                  onClick={onDiscover}
                >
                    {_("Add FCoE disk(s)")}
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
