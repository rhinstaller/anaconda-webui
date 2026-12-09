/*
 * Copyright (C) 2026 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import cockpit from "cockpit";

import React, { useEffect, useState } from "react";
import { Button } from "@patternfly/react-core/dist/esm/components/Button/index.js";
import { DropdownItem } from "@patternfly/react-core/dist/esm/components/Dropdown/index.js";
import {
    Form,
    FormFieldGroup,
    FormFieldGroupHeader,
    FormGroup,
} from "@patternfly/react-core/dist/esm/components/Form/index.js";
import { List, ListItem } from "@patternfly/react-core/dist/esm/components/List/index.js";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalVariant } from "@patternfly/react-core/dist/esm/components/Modal/index.js";
import { TextInput } from "@patternfly/react-core/dist/esm/components/TextInput/index.js";
import { Flex, FlexItem } from "@patternfly/react-core/dist/esm/layouts/Flex/index.js";

import {
    getCanSetInitiator,
    getInitiator,
    getIsSupported,
    runDiscover,
    runLogin,
    setInitiator,
} from "../../../apis/storage_iscsi.js";

import { objectsFromDbus } from "../../../apis/helpers.js";
import { findNewDevices } from "../../../helpers/storage.js";

import { ModalError } from "cockpit-components-inline-notification.jsx";

const _ = cockpit.gettext;
const idPrefix = "add-iscsi-target-dialog";

export const AddISCSITarget = ({ onOpen }) => {
    const [isSupported, setIsSupported] = useState(false);

    useEffect(() => {
        getIsSupported().then(setIsSupported, () => setIsSupported(false));
    }, []);

    return (
        <DropdownItem
          id={idPrefix + "-button"}
          isDisabled={!isSupported}
          onClick={onOpen}
          value="iscsi"
        >
            {_("Add iSCSI target")}
        </DropdownItem>
    );
};

export const DiscoverISCSITargetModal = ({ dispatch, onClose }) => {
    const [canSetInitiator, setCanSetInitiator] = useState(false);
    const [discoveryUsername, setDiscoveryUsername] = useState("");
    const [discoveryPassword, setDiscoveryPassword] = useState("");
    const [discoveredNodes, setDiscoveredNodes] = useState();
    const [isInProgress, setIsInProgress] = useState(false);
    const [error, setError] = useState(null);
    const [initiatorName, setInitiatorName] = useState("");
    const [targetIPAddress, setTargetIPAddress] = useState("");
    const [loginNode, setLoginNode] = useState(null);
    const portal = { "ip-address": targetIPAddress };

    useEffect(() => {
        const updateFields = async () => {
            try {
                setInitiatorName(await getInitiator());
                setCanSetInitiator(await getCanSetInitiator());
            } catch (e) {
                setError(e);
            }
        };
        updateFields();
    }, []);

    const onDiscover = async () => {
        setError(null);
        setIsInProgress(true);
        setDiscoveredNodes(undefined);
        if (canSetInitiator) {
            try {
                await setInitiator({ initiator: initiatorName });
            } catch (e) {
                setIsInProgress(false);
                setError(e);
                return;
            }
        }
        await runDiscover({
            credentials: { password: discoveryPassword, username: discoveryUsername },
            onFail: exc => {
                setIsInProgress(false);
                setError(exc);
            },
            onSuccess: nodes => {
                setDiscoveredNodes(objectsFromDbus(nodes));
                setIsInProgress(false);
            },
            portal,
        });
    };

    return (
        <>
            <Modal
              id={idPrefix + "-discover-modal"}
              isOpen
              onClose={isInProgress ? undefined : onClose}
              position="top"
              variant={ModalVariant.medium}
            >
                <ModalHeader title={_("Discover iSCSI targets")} />
                <ModalBody>
                    <Form isHorizontal>
                        {error && <ModalError dialogError={error.message} id={idPrefix + "-error"} />}
                        <FormGroup fieldId={idPrefix + "-initiator-name"} label={_("Initiator name")}>
                            <TextInput
                              id={idPrefix + "-initiator-name"}
                              isDisabled={isInProgress || !canSetInitiator}
                              onChange={(_event, value) => setInitiatorName(value)}
                              value={initiatorName}
                            />
                        </FormGroup>
                        <FormGroup fieldId={idPrefix + "-target-ip-address"} label={_("Target IP address")}>
                            <TextInput
                              id={idPrefix + "-target-ip-address"}
                              isDisabled={isInProgress}
                              onChange={(_event, value) => setTargetIPAddress(value)}
                              value={targetIPAddress}
                            />
                        </FormGroup>
                        <FormFieldGroup
                          header={
                              <FormFieldGroupHeader
                                titleText={{ id: idPrefix + "-chap-discovery-title", text: _("CHAP discovery authentication") }}
                              />
                          }
                        >
                            <FormGroup fieldId={idPrefix + "-discovery-username"} label={_("User name")}>
                                <TextInput
                                  id={idPrefix + "-discovery-username"}
                                  isDisabled={isInProgress}
                                  onChange={(_event, value) => setDiscoveryUsername(value)}
                                  value={discoveryUsername}
                                />
                            </FormGroup>
                            <FormGroup fieldId={idPrefix + "-discovery-password"} label={_("Password")}>
                                <TextInput
                                  id={idPrefix + "-discovery-password"}
                                  isDisabled={isInProgress}
                                  onChange={(_event, value) => setDiscoveryPassword(value)}
                                  type="password"
                                  value={discoveryPassword}
                                />
                            </FormGroup>
                        </FormFieldGroup>
                        {discoveredNodes &&
                            <FormFieldGroup
                              header={
                                  <FormFieldGroupHeader
                                    titleText={{ id: idPrefix + "-available-targets-title", text: _("Available targets") }}
                                  />
                              }
                            >
                                <List id={idPrefix + "-available-targets"} isPlain>
                                    {discoveredNodes.map((node, index) => (
                                        <ListItem id={idPrefix + "-available-target-" + index} key={node.name}>
                                            <Flex>
                                                <FlexItem id={idPrefix + "-available-target-" + index + "-name"}>
                                                    {node.name}
                                                </FlexItem>
                                                <Button
                                                  id={idPrefix + "-available-target-" + index + "-login"}
                                                  isDisabled={isInProgress}
                                                  isInline
                                                  onClick={() => setLoginNode(node)}
                                                  variant="link"
                                                >
                                                    {_("Log in")}
                                                </Button>
                                            </Flex>
                                        </ListItem>
                                    ))}
                                </List>
                            </FormFieldGroup>}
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
            {loginNode &&
                <LoginISCSITargetModal
                  dispatch={dispatch}
                  node={loginNode}
                  onClose={() => setLoginNode(null)}
                  onSuccess={onClose}
                  portal={portal}
                />}
        </>
    );
};

const LoginISCSITargetModal = ({ dispatch, node, onClose, onSuccess, portal }) => {
    const [chapPassword, setChapPassword] = useState("");
    const [chapUsername, setChapUsername] = useState("");
    const [error, setError] = useState(null);
    const [loginInProgress, setLoginInProgress] = useState(false);

    const onLogin = () => {
        setError(null);
        setLoginInProgress(true);

        return runLogin({
            credentials: { password: chapPassword, username: chapUsername },
            node,
            onFail: exc => {
                setLoginInProgress(false);
                setError(exc);
            },
            onSuccess: () => {
                // Unlike doing the the complete storageReset, finding the devices
                // just updates the live storage model (as in the GTK frontend).
                return findNewDevices({
                    dispatch,
                    onFail: exc => {
                        setLoginInProgress(false);
                        setError(exc);
                    },
                    onSuccess: () => {
                        setLoginInProgress(false);
                        onSuccess();
                    },
                });
            },
            portal,
        });
    };

    return (
        <Modal
          id={idPrefix + "-login-modal"}
          isOpen
          onClose={loginInProgress ? undefined : onClose}
          position="top"
          variant={ModalVariant.medium}
        >
            <ModalHeader title={cockpit.format(_("Log in to iSCSI target $0"), node.name)} />
            <ModalBody>
                <Form isHorizontal>
                    {error && <ModalError dialogError={error.message} id={idPrefix + "-error"} />}
                    <FormFieldGroup
                      header={
                          <FormFieldGroupHeader
                            titleText={{ id: idPrefix + "-chap-login-title", text: _("CHAP credentials for initiator authentication by target") }}
                          />
                      }
                    >
                        <FormGroup fieldId={idPrefix + "-chap-username"} label={_("User name")}>
                            <TextInput
                              id={idPrefix + "-chap-username"}
                              isDisabled={loginInProgress}
                              onChange={(_event, value) => setChapUsername(value)}
                              value={chapUsername}
                            />
                        </FormGroup>
                        <FormGroup fieldId={idPrefix + "-chap-password"} label={_("Password")}>
                            <TextInput
                              id={idPrefix + "-chap-password"}
                              isDisabled={loginInProgress}
                              onChange={(_event, value) => setChapPassword(value)}
                              type="password"
                              value={chapPassword}
                            />
                        </FormGroup>
                    </FormFieldGroup>
                </Form>
            </ModalBody>
            <ModalFooter>
                <Button
                  id={idPrefix + "-login"}
                  isDisabled={loginInProgress}
                  isLoading={loginInProgress}
                  onClick={onLogin}
                >
                    {_("Log in")}
                </Button>
                <Button
                  id={idPrefix + "-cancel"}
                  isDisabled={loginInProgress}
                  onClick={onClose}
                  variant="link"
                >
                    {_("Cancel")}
                </Button>
            </ModalFooter>
        </Modal>
    );
};
