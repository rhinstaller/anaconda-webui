/*
 * Copyright (C) 2022 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import cockpit from "cockpit";

import React, { useContext, useEffect, useRef, useState } from "react";
import { Alert } from "@patternfly/react-core/dist/esm/components/Alert/index.js";
import { Button } from "@patternfly/react-core/dist/esm/components/Button/index.js";
import { Divider } from "@patternfly/react-core/dist/esm/components/Divider/index.js";
import { FormGroup, FormSection } from "@patternfly/react-core/dist/esm/components/Form/index.js";
import { Menu, MenuContent, MenuItem, MenuList } from "@patternfly/react-core/dist/esm/components/Menu/index.js";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@patternfly/react-core/dist/esm/components/Modal/index.js";
import { Title } from "@patternfly/react-core/dist/esm/components/Title/index.js";
import { Flex, FlexItem } from "@patternfly/react-core/dist/esm/layouts/Flex/index.js";
import { Stack } from "@patternfly/react-core/dist/esm/layouts/Stack/index.js";
import { SyncAltIcon } from "@patternfly/react-icons/dist/esm/icons/sync-alt-icon";

import { setBootloaderDrive } from "../../../apis/storage_bootloader.js";
import { setSelectedDisks } from "../../../apis/storage_disks_selection.js";

import { debug as loggerDebug } from "../../../helpers/log.js";
import { getDeviceChildren, getDiskSerial, rescanDevices, selectDefaultDisks } from "../../../helpers/storage.js";
import { checkIfArraysAreEqual } from "../../../helpers/utils.js";

import { StorageContext } from "../../../contexts/Common.jsx";

import {
    useDiskTotalSpace,
    useOriginalDevices,
    useOriginalExistingSystems,
    useRequiredSize,
} from "../../../hooks/Storage.jsx";

import { EmptyStatePanel } from "cockpit-components-empty-state.jsx";

import { SpecializedDisksSelect } from "./SpecializedDisksSelect.jsx";

import "./InstallationDestination.scss";

const _ = cockpit.gettext;
const N_ = cockpit.noop;

const idPrefix = "anaconda-screen-method";
const debug = loggerDebug.bind(null, idPrefix + ":");

const DeviceExistingInstallation = ({ device }) => {
    const originalExistingSystems = useOriginalExistingSystems();
    const devices = useOriginalDevices();
    const children = getDeviceChildren({ device, deviceData: devices });
    const existingSystemsOnDevice = originalExistingSystems.filter(
        system => system.devices.v.some(device => children.includes(device))
    );

    if (existingSystemsOnDevice.length === 0) {
        return null;
    }

    return (
        cockpit.format(
            _("Currently installed: $0"),
            existingSystemsOnDevice.map(system => system["os-name"].v).join(", ")
        )
    );
};

const DiskSerial = ({ device }) => {
    const devices = useOriginalDevices();
    const serial = getDiskSerial(devices[device]);

    return serial ? cockpit.format(_("Serial number: $0"), serial) : null;
};

const DiskContents = ({ device }) => {
    const devices = useOriginalDevices();
    const partitions = (devices[device]?.children.v || []).filter(child => devices[child]?.type.v === "partition");
    const diskFormat = devices[device]?.formatData.type.v;
    // A disk can also hold a file system, LVM or RAID without a partition table
    const diskIsFormatted = diskFormat && diskFormat !== "disklabel";
    const contents = partitions.length === 0 && diskIsFormatted ? [device] : partitions;

    if (contents.length === 0) {
        return null;
    }

    return cockpit.format(_("Contents: $0"), contents.map(content => {
        const { formatData, size } = devices[content];
        const label = formatData.attrs?.v?.label;
        const description = formatData.description.v;

        return cockpit.format(
            _("$0 ($1)"),
            label ? cockpit.format("$0, $1", label, description) : description,
            cockpit.format_bytes(size.v)
        );
    }).join("; "));
};

const LocalDisksSelect = ({
    dispatch,
    idPrefix,
    isRescanningDisks,
    onCritFail,
    setIsRescanningDisks,
    setUnappliedSelection,
    unappliedSelection,
}) => {
    const { diskSelection } = useContext(StorageContext);
    const devices = useOriginalDevices();

    const onSelect = (event, disk) => {
        if (disk === "rescan") {
            return;
        }

        const newSelection = unappliedSelection.includes(disk)
            ? unappliedSelection.filter(selectedDisk => selectedDisk !== disk)
            : unappliedSelection.concat(disk);

        setUnappliedSelection(newSelection);
    };

    const rescanErrorHandler = onCritFail({
        context: N_("Rescanning of the disks failed.")
    });
    const onClickRescan = () => rescanDisks(
        setIsRescanningDisks,
        dispatch,
        rescanErrorHandler,
    );

    const rescanDisksButton = (
        <Button
          icon={!isRescanningDisks && <SyncAltIcon />}
          className={idPrefix + "-disk-selection-rescan"}
          id={idPrefix + "-rescan-disks"}
          isAriaDisabled={isRescanningDisks}
          isInline
          isLoading={isRescanningDisks}
          onClick={onClickRescan}
          variant="link"
        >
            {_("Rescan devices")}
        </Button>
    );

    return (
        <Stack className={idPrefix + "-disk-selection-stack"}>
            {rescanDisksButton}
            <Divider />
            {diskSelection.usableDisks.length === 0 && (
                <EmptyStatePanel paragraph={_("No disks available")} />
            )}
            {diskSelection.usableDisks.length > 0 &&
            <>
                <Menu
                  isScrollable
                  isPlain
                  onSelect={onSelect}
                  selected={unappliedSelection}
                >
                    <MenuContent>
                        <MenuList>
                            {diskSelection.usableDisks.map(disk => (
                                <MenuItem
                                  description={
                                      <Flex spaceItems={{ default: "spaceItemsSm" }}>
                                          <FlexItem>
                                              {cockpit.format(
                                                  _("$0 $1"),
                                                  cockpit.format_bytes(devices[disk]?.total.v),
                                                  devices[disk]?.type.v
                                              )}
                                          </FlexItem>
                                          <FlexItem>
                                              <DeviceExistingInstallation device={disk} />
                                          </FlexItem>
                                          <FlexItem>
                                              <DiskSerial device={disk} />
                                          </FlexItem>
                                          <FlexItem>
                                              <DiskContents device={disk} />
                                          </FlexItem>
                                      </Flex>
                                  }
                                  hasCheckbox
                                  id={idPrefix + "-disk-selection-menu-item-" + disk}
                                  isAriaDisabled={isRescanningDisks}
                                  isSelected={unappliedSelection.includes(disk)}
                                  itemId={disk}
                                  key={disk}
                                >
                                    <Flex spaceItems={{ default: "spaceItemsSm" }}>
                                        <FlexItem>
                                            {cockpit.format(
                                                _("$0 ($1)"),
                                                devices[disk]?.description.v,
                                                devices[disk]?.name.v
                                            )}
                                        </FlexItem>
                                    </Flex>
                                </MenuItem>
                            ))}
                        </MenuList>
                    </MenuContent>
                </Menu>
            </>}
        </Stack>
    );
};

const rescanDisks = (setIsRescanningDisks, dispatch, errorHandler) => {
    setIsRescanningDisks(true);
    rescanDevices({
        dispatch,
        onFail: exc => {
            setIsRescanningDisks(false);
            errorHandler(exc);
        },
        onSuccess: () => {
            setIsRescanningDisks(false);
        },
    });
};

export const InstallationDestination = ({
    dispatch,
    idPrefix,
    isFirstScreen,
    onCritFail,
    setIsDestinationValid,
}) => {
    const refUsableDisks = useRef();
    const { diskSelection } = useContext(StorageContext);
    const devices = useOriginalDevices();
    const usableDisksStr = diskSelection.usableDisks.join(",");

    debug("DiskSelector: devices: ", JSON.stringify(Object.keys(devices)), ", diskSelection: ", JSON.stringify(diskSelection));

    useEffect(() => {
        refUsableDisks.current = false;
    }, [usableDisksStr]);

    useEffect(() => {
        // Select default disks for the partitioning on component mount
        if (refUsableDisks.current === true) {
            return;
        }

        refUsableDisks.current = true;

        const defaultDisks = selectDefaultDisks({
            ignoredDisks: diskSelection.ignoredDisks,
            selectedDisks: diskSelection.selectedDisks,
            usableDisks: diskSelection.usableDisks,
        });

        if (!checkIfArraysAreEqual(diskSelection.selectedDisks, defaultDisks)) {
            setSelectedDisks({ drives: defaultDisks });
        }
    }, [diskSelection]);

    const selectedDisksCnt = diskSelection.selectedDisks.length;
    const diskTotalSpace = useDiskTotalSpace();
    const requiredSize = useRequiredSize();

    useEffect(() => {
        if (selectedDisksCnt === 0) {
            setIsDestinationValid(false);
            return;
        }

        if (diskTotalSpace == null || requiredSize == null) {
            setIsDestinationValid(undefined);
            return;
        }

        setIsDestinationValid(diskTotalSpace >= requiredSize);
    }, [selectedDisksCnt, diskTotalSpace, requiredSize, setIsDestinationValid]);

    const headingLevel = isFirstScreen ? "h3" : "h2";

    return (
        <FormSection
          title={
              <Flex
                alignItems={{ default: "alignItemsCenter" }}
                justifyContent={{ default: "justifyContentSpaceBetween" }}
              >
                  <Title headingLevel={headingLevel} id={idPrefix + "-disk-selector-title"}>
                      {_("Destination")}
                  </Title>
                  <SpecializedDisksSelect dispatch={dispatch} />
              </Flex>
          }
        >
            <FormGroup>
                <Flex direction={{ default: "column" }} spaceItems={{ default: "spaceItemsSm" }}>
                    {diskSelection.selectedDisks.map(disk => (
                        <Flex key={disk} id={idPrefix + "-target-disk-" + disk}>
                            <FlexItem>
                                {cockpit.format(
                                    _("$0 ($1)"),
                                    devices[disk]?.description.v,
                                    devices[disk]?.name.v
                                )}
                            </FlexItem>
                            <FlexItem className={idPrefix + "-target-disk-size"}>
                                {cockpit.format(
                                    _("$0 $1"),
                                    cockpit.format_bytes(devices[disk]?.total.v),
                                    devices[disk]?.type.v
                                )}
                            </FlexItem>
                            <FlexItem className={idPrefix + "-target-disk-existing-os"}>
                                <DeviceExistingInstallation device={disk} />
                            </FlexItem>
                            <FlexItem className={idPrefix + "-target-disk-serial"}>
                                <DiskSerial device={disk} />
                            </FlexItem>
                            <FlexItem className={idPrefix + "-target-disk-contents"}>
                                <DiskContents device={disk} />
                            </FlexItem>
                        </Flex>
                    ))}
                    {diskSelection.selectedDisks.length > 0 && <InsufficientSpace />}
                    {diskSelection.selectedDisks.length === 0 && <NoDisksSelected />}
                    <ChangeDestination dispatch={dispatch} idPrefix={idPrefix} onCritFail={onCritFail} />
                </Flex>
            </FormGroup>
        </FormSection>
    );
};

const InsufficientSpace = () => {
    const diskTotalSpace = useDiskTotalSpace();
    const requiredSize = useRequiredSize();

    if (diskTotalSpace >= requiredSize) {
        return null;
    }

    return (
        <Alert
          isInline
          isPlain
          title={_("Insufficient disk space")}
          variant="warning"
        >
            {cockpit.format(_("Minimum of $0 required"), cockpit.format_bytes(requiredSize))}
        </Alert>
    );
};

const NoDisksSelected = () => (
    <Alert
      isInline
      isPlain
      title={_("No disks selected")}
      variant="danger"
    >
        {_("Please select at least one disk to continue")}
    </Alert>
);

const ChangeDestination = ({ dispatch, idPrefix, onCritFail }) => {
    const [isRescanningDisks, setIsRescanningDisks] = useState(false);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const { diskSelection } = useContext(StorageContext);
    const [unappliedSelection, setUnappliedSelection] = useState(diskSelection.selectedDisks);

    useEffect(() => {
        setUnappliedSelection(diskSelection.selectedDisks);
    }, [diskSelection.selectedDisks]);

    const onSave = async () => {
        await Promise.all([
            setSelectedDisks({ drives: unappliedSelection }),
            setBootloaderDrive({ drive: "" }),
        ]);
        setIsModalOpen(false);
    };

    return (
        <>
            <Button variant="link" id={idPrefix + "-change-destination-button"} isInline onClick={() => setIsModalOpen(true)}>
                {_("Change destination")}
            </Button>
            {isModalOpen && (
                <Modal
                  id={idPrefix + "-change-destination-modal"}
                  position="top" variant="small" isOpen onClose={() => setIsModalOpen(false)}
                >
                    <ModalHeader
                      title={_("Select destination")}
                    />
                    <ModalBody>
                        <LocalDisksSelect
                          dispatch={dispatch}
                          idPrefix={idPrefix}
                          isRescanningDisks={isRescanningDisks}
                          unappliedSelection={unappliedSelection}
                          onCritFail={onCritFail}
                          setUnappliedSelection={setUnappliedSelection}
                          setIsRescanningDisks={setIsRescanningDisks}
                        />
                    </ModalBody>
                    <ModalFooter>
                        {diskSelection.usableDisks.length > 0 && (
                            <>
                                <Button isAriaDisabled={isRescanningDisks} variant="primary" onClick={onSave}>
                                    {_("Select")}
                                </Button>
                                <Button isAriaDisabled={isRescanningDisks} variant="link" onClick={() => setIsModalOpen(false)}>
                                    {_("Cancel")}
                                </Button>
                            </>)}
                        {diskSelection.usableDisks.length === 0 && (
                            <Button variant="secondary" onClick={() => setIsModalOpen(false)}>
                                {_("Close")}
                            </Button>
                        )}
                    </ModalFooter>
                </Modal>
            )}
        </>
    );
};
