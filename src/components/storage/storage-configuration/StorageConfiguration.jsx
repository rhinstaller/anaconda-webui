/*
 * Copyright (C) 2024 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import React, { useContext, useEffect, useMemo, useState } from "react";
import { Form } from "@patternfly/react-core/dist/esm/components/Form/index.js";
import { useWizardFooter } from "@patternfly/react-core/dist/esm/components/Wizard/index.js";

import { applyStorage } from "../../../apis/storage_partitioning.js";

import { PageContext, StorageContext } from "../../../contexts/Common.jsx";

import { useOriginalDevices, usePartitioningReset } from "../../../hooks/Storage.jsx";

import { AnacondaWizardFooter } from "../../AnacondaWizardFooter.jsx";
import { createStorageValidationNotification } from "../Common.jsx";
import { MountPointMapping, usePartitioningReuse } from "../mount-point-mapping/MountPointMapping.jsx";
import { DiskEncryption } from "./DiskEncryption.jsx";
import { PartitioningScheme } from "./PartitioningScheme.jsx";

const SCREEN_ID = "anaconda-screen-storage-configuration";

/* Page initialization hook for the storage configuration screen.
 * The storage scenario can't change while this screen is shown, so the
 * selected hook stays the same across renders.
 */
export const useStorageConfigurationInit = () => {
    const { storageScenarioId } = useContext(StorageContext);
    const usePageInit = storageScenarioId === "mount-point-mapping"
        /* Create a new manual partitioning, reusing the previously assigned requests */
        ? usePartitioningReuse
        /* Reset partitioning on page load to prevent stacking planned changes */
        : usePartitioningReset;

    usePageInit();
};

export const StorageConfiguration = ({ dispatch, onCritFail }) => {
    const { storageScenarioId } = useContext(StorageContext);
    const isMountPointMapping = storageScenarioId === "mount-point-mapping";

    // Display custom footer
    const getFooter = useMemo(() => <CustomFooter />, []);

    useWizardFooter(getFooter);

    if (isMountPointMapping) {
        return <MountPointMapping />;
    }

    return (
        <GuidedStorageConfiguration
          dispatch={dispatch}
          onCritFail={onCritFail}
        />
    );
};

const GuidedStorageConfiguration = ({ dispatch, onCritFail }) => {
    const { setIsFormValid } = useContext(PageContext) ?? {};
    const { luks } = useContext(StorageContext);

    useEffect(() => {
        setIsFormValid(!luks.encrypted);
    }, [setIsFormValid, luks.encrypted]);

    return (
        <Form onSubmit={e => { e.preventDefault(); return false }}>
            <PartitioningScheme />
            <DiskEncryption
              dispatch={dispatch}
              onCritFail={onCritFail}
            />
        </Form>
    );
};

const CustomFooter = () => {
    const { setIsFormDisabled, setIsFormValid, setStepNotification } = useContext(PageContext) ?? {};
    const { luks, partitioning } = useContext(StorageContext);
    const devices = useOriginalDevices();
    const step = SCREEN_ID;
    const [partitioningApplied, setPartitioningApplied] = useState(false);

    const onNext = async ({ goToNextStep }) => {
        // If partitioning was already applied, proceed to next step
        if (partitioningApplied) {
            setPartitioningApplied(false);
            setStepNotification();
            goToNextStep();
            setIsFormDisabled(false);
            return;
        }

        setIsFormDisabled(true);
        try {
            const { validationReport } = await applyStorage({
                devices,
                luks,
                partitioning: partitioning.path,
                requests: partitioning.requests,
            });
            const notification = createStorageValidationNotification(validationReport, step);

            setStepNotification(notification);
            setPartitioningApplied(notification?.variant === "warning");
            // Applying the partitioning again would only fail again, this time with
            // a misleading error, because the disks are already used up.
            setIsFormValid(notification?.variant !== "danger");

            if (!notification) {
                goToNextStep();
            }
        } catch (ex) {
            setPartitioningApplied(false);
            setIsFormValid(false);
            setStepNotification({ message: ex.message || String(ex), step });
        } finally {
            setIsFormDisabled(false);
        }
    };

    return <AnacondaWizardFooter onNext={onNext} />;
};
