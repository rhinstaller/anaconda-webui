/*
 * Copyright (C) 2026 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import cockpit from "cockpit";

import React, { useState } from "react";
import { Dropdown, DropdownList } from "@patternfly/react-core/dist/esm/components/Dropdown/index.js";
import { MenuToggle } from "@patternfly/react-core/dist/esm/components/MenuToggle/index.js";

import { AddFCOETarget, DiscoverFCOETargetModal } from "./FCOETarget.jsx";
import { AddISCSITarget, DiscoverISCSITargetModal } from "./ISCSITarget.jsx";

const _ = cockpit.gettext;

const idPrefix = "configure-specialized-disks";

export const SpecializedDisksSelect = ({ dispatch }) => {
    const [isOpen, setIsOpen] = useState(false);
    const [isFCOEModalOpen, setIsFCOEModalOpen] = useState(false);
    const [isISCSIModalOpen, setIsISCSIModalOpen] = useState(false);

    return (
        <>
            <Dropdown
              isOpen={isOpen}
              onOpenChange={setIsOpen}
              onSelect={() => setIsOpen(false)}
              shouldFocusToggleOnSelect
              toggle={toggleRef => (
                  <MenuToggle
                    id={idPrefix + "-button"}
                    isExpanded={isOpen}
                    onClick={() => setIsOpen(_isOpen => !_isOpen)}
                    ref={toggleRef}
                  >
                      {_("Configure specialized & network disks")}
                  </MenuToggle>
              )}
            >
                <DropdownList>
                    <AddISCSITarget key="iscsi" onOpen={() => setIsISCSIModalOpen(true)} />
                    <AddFCOETarget key="fcoe" onOpen={() => setIsFCOEModalOpen(true)} />
                </DropdownList>
            </Dropdown>
            {isISCSIModalOpen &&
                <DiscoverISCSITargetModal
                  dispatch={dispatch}
                  onClose={() => setIsISCSIModalOpen(false)}
                />}
            {isFCOEModalOpen &&
                <DiscoverFCOETargetModal
                  dispatch={dispatch}
                  onClose={() => setIsFCOEModalOpen(false)}
                />}
        </>
    );
};
