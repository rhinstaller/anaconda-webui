/*
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import cockpit from "cockpit";

import React, { useContext, useEffect, useState } from "react";
import { FormGroup, FormHelperText } from "@patternfly/react-core/dist/esm/components/Form/index.js";
import { FormSelect, FormSelectOption } from "@patternfly/react-core/dist/esm/components/FormSelect/index.js";
import { HelperText, HelperTextItem } from "@patternfly/react-core/dist/esm/components/HelperText/index.js";

import { getBootloaderSelection, setBootloaderType } from "../../../apis/storage_bootloader.js";

import { PageContext, StorageContext } from "../../../contexts/Common.jsx";

import { USE_CONFIGURED_STORAGE_SCENARIO_IDS } from "../scenarios/use-configured-storage/index.js";

const _ = cockpit.gettext;

export const BootloaderSelect = ({ idPrefix }) => {
    const { isFormDisabled, setIsFormDisabled, setStepNotification } = useContext(PageContext);
    const { diskSelection, partitioningOptions: { bootloaderTypes }, storageScenarioId } = useContext(StorageContext);
    const [selection, setSelection] = useState(null);
    const id = idPrefix + "-boot-loader";

    useEffect(() => {
        if (!bootloaderTypes.includes("SDBOOT")) {
            return;
        }
        let active = true;
        getBootloaderSelection().then(result => {
            if (active) {
                setSelection(result);
            }
        }, error => {
            if (active) {
                setStepNotification({ message: error.message || String(error), step: idPrefix, title: _("Could not read the boot loader choices") });
            }
        });
        return () => { active = false };
    }, [bootloaderTypes, idPrefix, setStepNotification]);

    if (!selection || !bootloaderTypes.includes(selection.current)) {
        return null;
    }

    const labels = { DEFAULT: _("GRUB (default)"), SDBOOT: "systemd-boot" };
    const configured = USE_CONFIGURED_STORAGE_SCENARIO_IDS.includes(storageScenarioId);
    const onChange = async (_event, type) => {
        setIsFormDisabled(true);
        try {
            await setBootloaderType({ type });
            setSelection({ ...selection, current: type });
            setStepNotification(null);
        } catch (error) {
            setStepNotification({ message: error.message || String(error), step: idPrefix, title: _("Could not change the boot loader") });
        } finally {
            setIsFormDisabled(false);
        }
    };

    return (
        <FormGroup fieldId={id} label={_("Boot loader")}>
            <FormSelect
              aria-describedby={id + "-help"}
              id={id}
              isDisabled={isFormDisabled || !selection.enabled || !storageScenarioId || configured || !diskSelection.selectedDisks.length}
              onChange={onChange}
              value={selection.current}
            >
                {bootloaderTypes.map(type => (
                    <FormSelectOption key={type} value={type} label={labels[type] ?? type} />
                ))}
            </FormSelect>
            <FormHelperText>
                <HelperText id={id + "-help"}>
                    <HelperTextItem>
                        {configured
                            ? _("The boot loader cannot be changed while using a configured storage layout.")
                            : _("Changing the boot loader resets the planned partitioning. No changes are written to disk yet.")}
                    </HelperTextItem>
                </HelperText>
            </FormHelperText>
        </FormGroup>
    );
};
