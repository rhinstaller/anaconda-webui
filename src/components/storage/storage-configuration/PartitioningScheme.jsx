/*
 * Copyright (C) 2026 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";

import React, { useContext, useEffect, useMemo, useRef, useState } from "react";
import { Alert } from "@patternfly/react-core/dist/esm/components/Alert/index.js";
import { Button } from "@patternfly/react-core/dist/esm/components/Button/index.js";
import { Checkbox } from "@patternfly/react-core/dist/esm/components/Checkbox/index.js";
import { Form, FormGroup, FormSection } from "@patternfly/react-core/dist/esm/components/Form/index.js";
import { MenuToggle } from "@patternfly/react-core/dist/esm/components/MenuToggle/index.js";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalVariant } from "@patternfly/react-core/dist/esm/components/Modal/index.js";
import { Select, SelectList, SelectOption } from "@patternfly/react-core/dist/esm/components/Select/index.js";
import { Spinner } from "@patternfly/react-core/dist/esm/components/Spinner/index.js";
import { Title } from "@patternfly/react-core/dist/esm/components/Title/index.js";
import { Flex } from "@patternfly/react-core/dist/esm/layouts/Flex/index.js";
import { Grid, GridItem } from "@patternfly/react-core/dist/esm/layouts/Grid/index.js";

import {
    createPartitioningFromRequest,
    getAutopartConfiguration,
    getAutopartDBusRequest,
    getPartitioningRequest,
    setPartitioningRequest,
} from "../../../apis/storage_partitioning.js";

import { StorageContext } from "../../../contexts/Common.jsx";

import { useMountPointConstraints } from "../../../hooks/Storage.jsx";

import { ListingTable } from "cockpit-components-table.jsx";

import "./PartitioningScheme.scss";

const _ = cockpit.gettext;
const idPrefix = "partitioning-scheme";

// Each preview creates and configures a partitioning, so wait for the user to stop fiddling.
const PREVIEW_DEBOUNCE_MS = 300;

const schemeLabels = {
    BTRFS: {
        getDescription: () => _("Snapshots and compression, with volumes sharing one pool"),
        getLabel: () => _("Btrfs"),
    },
    LVM: {
        getDescription: () => _("Volumes that can be resized after installation"),
        getLabel: () => _("LVM"),
    },
    LVM_THINP: {
        getDescription: () => _("Advanced LVM with thin provisioning"),
        getLabel: () => _("LVM thin provisioning"),
    },
    PLAIN: {
        getDescription: () => _("Simple and traditional layout"),
        getLabel: () => _("Standard partitions"),
    },
    STRATIS: {
        getDescription: () => _("Modern storage pooling"),
        getLabel: () => _("Stratis"),
    },
};

// A scheme this version has no name for is still usable, so fall back to its id.
const describeScheme = ({ hasFileSystemType, id }) => ({
    description: schemeLabels[id]?.getDescription(),
    hasFileSystemType,
    id,
    title: schemeLabels[id]?.getLabel() ?? id,
});

const getDefaultConfig = ({ defaultFileSystem, defaultScheme }) => ({
    excluded: [],
    fileSystem: defaultFileSystem,
    scheme: defaultScheme,
});

const getMountPointLabel = mountPoint => (
    mountPoint === "swap"
        ? _("Create a swap partition")
        : cockpit.format(_("Create a separate $0 partition"), mountPoint)
);

// A device without a mount point is swap, which is excluded under that name.
const getExcludeKey = device => device.mountPoint || device.format;

/* Returns the preview of the user's request (devices) and the mount points the
 * scheme can create (schemeMountPoints), which become the checkboxes.
 *
 * To learn which mount points the scheme can create, configure the request once
 * per scheme and file system with nothing excluded. Then configure the request
 * itself, so the last configured partitioning is always the one that gets saved.
 */
const usePreview = ({ reclaimActions, request }) => {
    const [preview, setPreview] = useState({ isLoading: true });
    const mountPointsCache = useRef({});
    const queue = useRef(Promise.resolve());

    useEffect(() => {
        let cancelled = false;
        const excluded = request["excluded-mount-points"].v;
        // The disks cannot change while the modal is open, so this identifies the list.
        const key = request["partitioning-scheme"].v + ":" + (request["file-system-type"]?.v ?? "");

        // Show the spinner, and the checkboxes when this scheme was seen before.
        setPreview({ isLoading: true, schemeMountPoints: mountPointsCache.current[key] });

        const configure = toConfigure => createPartitioningFromRequest({ configure: true, reclaimActions, request: toConfigure })
                .then(({ layout }) => layout);

        const timer = setTimeout(() => {
            // One partitioning at a time, so the newest request is also the last
            // one announced by the backend as the current layout.
            queue.current = queue.current.catch(() => {}).then(async () => {
                if (cancelled) {
                    return;
                }

                try {
                    const isCached = Object.hasOwn(mountPointsCache.current, key);
                    let devices;
                    if (!isCached) {
                        devices = await configure({ ...request, "excluded-mount-points": cockpit.variant("as", []) });
                        mountPointsCache.current[key] = [...new Set(devices.map(getExcludeKey))].sort();
                    }
                    // With nothing excluded, the run above already is the user's request.
                    if (isCached || excluded.length > 0) {
                        devices = await configure(request);
                    }
                    if (!cancelled) {
                        setPreview({ devices, isLoading: false, schemeMountPoints: mountPointsCache.current[key] });
                    }
                } catch (error) {
                    if (!cancelled) {
                        setPreview({ error, isLoading: false, schemeMountPoints: mountPointsCache.current[key] });
                    }
                }
            });
        }, PREVIEW_DEBOUNCE_MS);

        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [reclaimActions, request]);

    return preview;
};

const SelectField = ({ id, label, onChange, options, value }) => {
    const [isOpen, setIsOpen] = useState(false);

    return (
        <FormGroup label={label} fieldId={`${id}-toggle`}>
            <Select
              id={id}
              isOpen={isOpen}
              selected={value}
              onSelect={(_ev, selected) => { onChange(selected); setIsOpen(false) }}
              onOpenChange={setIsOpen}
              toggle={toggleRef => (
                  <MenuToggle
                    ref={toggleRef}
                    id={`${id}-toggle`}
                    isExpanded={isOpen}
                    isFullWidth
                    onClick={() => setIsOpen(!isOpen)}
                  >
                      {options.find(option => option.id === value).title}
                  </MenuToggle>
              )}
            >
                <SelectList>
                    {options.map(({ description, id: optionId, title }) => (
                        <SelectOption
                          key={optionId}
                          id={`${id}-${optionId}`}
                          value={optionId}
                          description={description}
                        >
                            {title}
                        </SelectOption>
                    ))}
                </SelectList>
            </Select>
        </FormGroup>
    );
};

const LayoutPreview = ({ devices, error }) => {
    if (error) {
        return (
            <Alert
              isInline
              variant="warning"
              id={idPrefix + "-preview-error"}
              title={_("Cannot create this layout on the selected disks")}
            >
                {error.message || String(error)}
            </Alert>
        );
    }

    if (!devices) {
        return null;
    }

    // Mount points in path order, then devices without one such as swap.
    const sorted = [...devices].sort((a, b) => {
        if (!a.mountPoint || !b.mountPoint) {
            return (a.mountPoint ? 0 : 1) - (b.mountPoint ? 0 : 1);
        }
        return a.mountPoint.localeCompare(b.mountPoint);
    });

    return (
        <ListingTable
          aria-label={_("Storage layout preview")}
          columns={[
              { title: _("Mount point") },
              { title: _("Size") },
              { title: _("Type") },
          ]}
          id={idPrefix + "-preview"}
          rows={sorted.map(({ deviceName, format, mountPoint, size }) => ({
              columns: [
                  { props: { className: idPrefix + "__mount-point" }, title: mountPoint || format },
                  cockpit.format_bytes(size),
                  format,
              ],
              props: {
                  "data-device": deviceName,
                  "data-format": format,
                  "data-mount": mountPoint,
                  key: deviceName,
              },
          }))}
          variant="compact"
        />
    );
};

const ConfigureModal = ({ initialConfig, initialRequest, onCancel, onSave, reclaimActions }) => {
    const { partitioningOptions } = useContext(StorageContext);
    const { supportedFileSystems } = partitioningOptions;
    const schemes = partitioningOptions.supportedSchemes.map(describeScheme);
    const constraints = useMountPointConstraints();
    const [config, setConfig] = useState(initialConfig);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [submitError, setSubmitError] = useState();

    const scheme = schemes.find(s => s.id === config.scheme);
    const hasFileSystemType = scheme?.hasFileSystemType ?? false;
    // Keep the exclusions this scheme ignores, a switch back may create them.
    const request = useMemo(
        () => getAutopartDBusRequest({ ...config, baseRequest: initialRequest, hasFileSystemType }),
        [config, hasFileSystemType, initialRequest]
    );
    const { devices, error, isLoading, schemeMountPoints } = usePreview({ reclaimActions, request });

    // Mount points the platform needs to boot are not negotiable.
    const required = (constraints ?? []).map(constraint => constraint["mount-point"].v);
    const optionalMountPoints = (schemeMountPoints ?? []).filter(mountPoint => !required.includes(mountPoint));

    const toggleMountPoint = (mountPoint, isCreated) => setConfig({
        ...config,
        excluded: isCreated
            ? config.excluded.filter(excluded => excluded !== mountPoint)
            : [...config.excluded, mountPoint],
    });

    const handleSave = async () => {
        setIsSubmitting(true);
        setSubmitError();
        try {
            await onSave(request);
        } catch (exception) {
            setSubmitError(exception);
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleCancel = async () => {
        setIsSubmitting(true);
        setSubmitError();
        try {
            await onCancel();
        } catch (exception) {
            setSubmitError(exception);
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <Modal
          id={idPrefix + "-modal"}
          isOpen
          onClose={handleCancel}
          variant={ModalVariant.medium}
        >
            <ModalHeader />
            <ModalBody>
                <Grid hasGutter>
                    <GridItem span={6}>
                        <Form onSubmit={e => { e.preventDefault(); return false }}>
                            <SelectField
                              id={idPrefix + "-scheme"}
                              label={_("Partitioning scheme")}
                              value={config.scheme}
                              onChange={newScheme => setConfig({ ...config, scheme: newScheme })}
                              options={schemes}
                            />
                            {hasFileSystemType &&
                            <SelectField
                              id={idPrefix + "-file-system"}
                              label={_("File system")}
                              value={config.fileSystem}
                              onChange={fileSystem => setConfig({ ...config, fileSystem })}
                              options={supportedFileSystems.map(id => ({ id, title: id }))}
                            />}
                            {optionalMountPoints.length > 0 &&
                            <FormGroup>
                                {optionalMountPoints.map(mountPoint => (
                                    <Checkbox
                                      key={mountPoint}
                                      id={`${idPrefix}-create-${mountPoint.replace(/^\//, "").replace(/\//g, "-")}`}
                                      label={getMountPointLabel(mountPoint)}
                                      isChecked={!config.excluded.includes(mountPoint)}
                                      isDisabled={isLoading}
                                      onChange={(_ev, isCreated) => toggleMountPoint(mountPoint, isCreated)}
                                    />
                                ))}
                            </FormGroup>}
                            <Button
                              variant="link"
                              isInline
                              id={idPrefix + "-reset"}
                              onClick={() => setConfig(getDefaultConfig(partitioningOptions))}
                            >
                                {_("Reset to defaults")}
                            </Button>
                        </Form>
                    </GridItem>
                    <GridItem span={6}>
                        <Flex spaceItems={{ default: "spaceItemsSm" }} direction={{ default: "column" }}>
                            <Title headingLevel="h4">{_("Preview")}</Title>
                            {isLoading
                                ? <Spinner size="xl" id={idPrefix + "-preview-spinner"} />
                                : <LayoutPreview devices={devices} error={error} />}
                            {submitError &&
                            <Alert
                              isInline
                              variant="danger"
                              id={idPrefix + "-submit-error"}
                              title={_("Cannot apply this storage layout")}
                            >
                                {submitError.message || String(submitError)}
                            </Alert>}
                        </Flex>
                    </GridItem>
                </Grid>
            </ModalBody>
            <ModalFooter>
                <Button
                  variant="primary"
                  id={idPrefix + "-save"}
                  isDisabled={isLoading || !!error || isSubmitting}
                  onClick={handleSave}
                >
                    {_("Save")}
                </Button>
                <Button
                  variant="link"
                  id={idPrefix + "-cancel"}
                  isDisabled={isLoading || isSubmitting}
                  onClick={handleCancel}
                >
                    {_("Cancel")}
                </Button>
            </ModalFooter>
        </Modal>
    );
};

export const PartitioningScheme = () => {
    const { partitioning, partitioningOptions, reclaimActions } = useContext(StorageContext);
    const [modalState, setModalState] = useState();
    // The request is the configuration. Keeping a copy here would go stale as
    // soon as the screen is left and remounted.
    const config = getAutopartConfiguration(
        partitioning.requests[0],
        partitioningOptions.defaultFileSystem
    );
    const { defaultScheme, supportedSchemes } = partitioningOptions;
    const scheme = describeScheme(
        supportedSchemes.find(s => s.id === config.scheme) ??
        supportedSchemes.find(s => s.id === defaultScheme) ??
        supportedSchemes[0]
    );
    const canConfigureLayout = supportedSchemes.length > 1;

    const openModal = async () => {
        // The store keeps requests without DBus variants, but the modal has to
        // build and restore the request in the form the backend accepts.
        const request = await getPartitioningRequest({ partitioning: partitioning.path });
        setModalState({ config, partitioningPath: partitioning.path, request });
    };

    const closeWithRequest = async request => {
        await setPartitioningRequest({ partitioning: modalState.partitioningPath, request });
        setModalState();
    };

    return (
        <FormSection title={<Title headingLevel="h3">{_("Storage layout")}</Title>}>
            <FormGroup>
                <Flex direction={{ default: "row" }} spaceItems={{ default: "spaceItemsSm" }} alignItems={{ default: "alignItemsBaseline" }}>
                    <div id={idPrefix + "-summary"}>
                        {cockpit.format(_("Storage will be automatically configured using $0."), scheme.title)}
                    </div>
                    {canConfigureLayout &&
                    <Button
                      variant="link"
                      isInline
                      id={idPrefix + "-change"}
                      onClick={openModal}
                    >
                        {_("Change")}
                    </Button>}
                </Flex>
            </FormGroup>
            {canConfigureLayout && modalState &&
            <ConfigureModal
              initialConfig={modalState.config}
              initialRequest={modalState.request}
              onCancel={() => closeWithRequest(modalState.request)}
              onSave={closeWithRequest}
              reclaimActions={reclaimActions}
            />}
        </FormSection>
    );
};
