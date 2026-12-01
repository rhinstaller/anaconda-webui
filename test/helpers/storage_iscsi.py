# Copyright (C) 2026 Red Hat, Inc.
# SPDX-License-Identifier: LGPL-2.1-or-later

import os
import re
import sys

from testlib import Error, wait  # pylint: disable=import-error

HELPERS_DIR = os.path.dirname(__file__)
sys.path.append(HELPERS_DIR)

INITIATOR_FILE = "/etc/iscsi/initiatorname.iscsi"

# Directory for the backing files of the 'fileio' backstores on the iSCSI server
# machine. The files are sparse, so only the data actually written to the
# exported disk takes space.
BACKSTORE_DIR = "/var/tmp"

# UDisks2 reports a failed CHAP authentication during discovery with this
# message. Cockpit's storage module relies on it as well, see
# cockpit/pkg/storaged/iscsi/create-dialog.jsx.
ISCSI_DISCOVERY_AUTH_ERROR = "initiator failed authorization"

# UDisks2 reports a failed login (wrong password or an initiator which is not
# authorized by the ACL of the target) with a message containing
# "authorization", the exact wording differs between the failure causes.
ISCSI_LOGIN_AUTH_ERROR = "authorization"


def backstore_name(target_iqn):
    """Name of the backstore of the disk exported by the given target

    Each target of the server needs its own backstore, so the name of the
    target is used as a suffix. It ends up as a directory name in configfs,
    hence the characters which are not allowed there (eg. the colon of an IQN)
    are replaced.
    """
    return "test-" + re.sub(r"[^a-zA-Z0-9_.-]", "-", target_iqn)

# Addresses of the machines provisioned for an iSCSI test
INSTALLER_IP = "10.111.113.1"
ISCSI_SERVER_IP = "10.111.113.2"
DNS_IP = "10.111.112.100"

def iscsi_provision(image="fedora-rawhide", memory_mb=1024, **server_options):
    """Machines required by an iSCSI test

    The installer machine gets an additional interface on the network shared by
    the machines of the test so that it can reach the iSCSI server machine.
    """
    return {
        "0": {"address": f"{INSTALLER_IP}/20", "dns": DNS_IP, "mcast_network": True},
        "iscsi-server": {
            "address": f"{ISCSI_SERVER_IP}/20", "dns": DNS_IP,
            "image": image, "memory_mb": memory_mb,
            "inherit_machine_class": False, **server_options
        }
    }


class StorageISCSIHelpers():
    """Helpers for the iSCSI tests: server setup and installer UI interaction

    A test normally provisions an iSCSI server machine with
    ``iscsi_provision()`` and passes it to the helper together with the
    installer machine::

        class TestStorageISCSI(anacondalib.VirtInstallMachineCase, StorageCase):
            provision = iscsi_provision()

            def testBasicCHAP(self):
                ...
                iscsi = StorageISCSIHelpers(self.machines['iscsi-server'], m)

    To run a test against an existing iSCSI server instead of provisioning the
    server machine, comment out the ``provision`` line of the test class and
    instantiate the helper with ``None`` as the server and the address of the
    existing server as ``target_ip``::

        class TestStorageISCSI(anacondalib.VirtInstallMachineCase, StorageCase):
            # provision = iscsi_provision()

            def testBasicCHAP(self):
                ...
                iscsi = StorageISCSIHelpers(None, m, target_ip="10.43.136.55")

    In this mode the helper does not configure the server: the
    ``setup_iscsi_server()`` calls only log the address of the external server
    and return. The server therefore has to be prepared by hand, with targets
    and credentials matching the defaults set in ``__init__`` (target IQN,
    initiator IQN, user name and passwords), unless a test passes different
    values to the constructor. Note that the tests use disks of various sizes,
    some targets without CHAP for the discovery or the login, and some export
    more than one target.
    """

    def __init__(
            self,
            server=None,
            client=None,
            target_ip=ISCSI_SERVER_IP,
            target_iqn="iqn.2015-09.cockpit.lan",
            initiator_iqn="iqn.2015-10.cockpit.lan"
    ):
        self.server = server
        self.client = client
        self.target_ip = target_ip
        self.target_iqn = target_iqn
        self.initiator_iqn = initiator_iqn
        self.user_name = "admin"
        self.discovery_password = "foobar"
        self.auth_password = "barfoo"

    def setup_iscsi_server(self, size="50M", sparse_file=False, discovery_auth=True,
                           login_auth=True, target_iqn=None):
        """Setup an iSCSI target with authentication for discovery and login

        The target of the helper is used unless 'target_iqn' is given. Call the
        method repeatedly with different target names to export more disks from
        the server, each target gets a backstore of its own.

        The exported disk is a ramdisk by default, which allocates the memory of
        the server machine upfront, so it has to be kept small. Use
        'sparse_file' for a disk backed by a sparse file instead: it does not
        consume the memory and the space is allocated only when it is written
        to, so it can be big enough for the installation (eg. size="10G" for a
        disk holding the root partition).

        Use discovery_auth=False for a target holding the root filesystem. The
        kernel command line of the installed system can carry only a single
        credential pair (netroot=iscsi:user:password@...), which the initramfs
        uses for the discovery as well as for the login, so a target requiring
        a different password for the discovery can never be reached on boot.
        The login stays protected by CHAP. Unlike the authentication of the
        login, the setting is a property of the server, not of a target, so the
        last call wins.

        Use login_auth=False for a target accepting the login without CHAP
        credentials. The initiator is still authorized by its name, as the ACL
        of the target is created in any case.
        """
        target_iqn = target_iqn or self.target_iqn

        if not self.server:
            self.client.execute(f"echo Using external iSCSI server {self.target_ip}")
            return

        name = backstore_name(target_iqn)
        if sparse_file:
            backstore = "fileio"
            create_backstore = (f"targetcli /backstores/fileio create name={name} size={size} "
                                f"file_or_dev={BACKSTORE_DIR}/{name}.img sparse=true")
        else:
            backstore = "ramdisk"
            create_backstore = f"targetcli /backstores/ramdisk create {name} {size}"

        if discovery_auth:
            set_discovery_auth = (f"targetcli /iscsi set discovery_auth enable=1 "
                                  f"userid={self.user_name} password={self.discovery_password}")
        else:
            set_discovery_auth = "targetcli /iscsi set discovery_auth enable=0"

        if login_auth:
            set_acl_auth = (f"targetcli /iscsi/{target_iqn}/tpg1/acls/{self.initiator_iqn} "
                            f"set auth userid={self.user_name} password={self.auth_password}")
        else:
            set_acl_auth = ""

        self.server.execute("""
                  export TERM=dumb
                  %(create_backstore)s
                  %(set_discovery_auth)s
                  targetcli /iscsi create %(tgt)s
                  targetcli /iscsi/%(tgt)s/tpg1/luns create /backstores/%(backstore)s/%(name)s
                  targetcli /iscsi/%(tgt)s/tpg1 set attribute authentication=%(authentication)s
                  targetcli /iscsi/%(tgt)s/tpg1/acls create %(ini)s
                  %(set_acl_auth)s
                  """ % {
                      "tgt": target_iqn,
                      "name": name,
                      "ini": self.initiator_iqn,
                      "authentication": 1 if login_auth else 0,
                      "backstore": backstore,
                      "create_backstore": create_backstore,
                      "set_discovery_auth": set_discovery_auth,
                      "set_acl_auth": set_acl_auth
                    })
        self.server.execute("""
                  firewall-cmd --add-port=3260/tcp --permanent
                  systemctl reload firewalld""")

    def get_device_node(self, target_iqn=None, lun=0):
        """Return the kernel device node (eg. 'sda') of an attached iSCSI disk

        The disk exported by 'target_iqn' is looked up by its persistent
        /dev/disk/by-path link. Without a target any attached iSCSI disk is
        returned, which is enough for a test attaching a single disk.

        The device shows up asynchronously after the iSCSI login and its name
        depends on the probing order, so it has to be looked up at runtime.
        """
        def find_device():
            if target_iqn:
                out = self.client.execute(f"""
                    for link in /dev/disk/by-path/*-iscsi-{target_iqn}-lun-{lun}; do
                        [ -e "$link" ] || continue
                        basename "$(readlink -f "$link")"
                    done""")
                return out.strip() or None

            out = self.client.execute("lsblk --scsi --noheadings --output NAME,VENDOR")
            for line in out.splitlines():
                fields = line.split()
                if len(fields) >= 2 and fields[1] == "LIO-ORG":
                    return fields[0]
            return None

        return wait(find_device, msg="Waiting for the iSCSI disk to appear")

    def attach_disk_cockpit(self, test_case, storage,
                            initiator_iqn, target_iqn,
                            user_name, discovery_password, auth_password):
        storage.enter_cockpit_storage()
        tc = test_case

        tc.click_devices_dropdown("Change iSCSI initiator name")
        tc.dialog({"name": initiator_iqn})

        tc.click_devices_dropdown("Add iSCSI portal")
        tc.dialog_wait_open()
        portal_vals = {"address": self.target_ip}
        # An empty discovery password means the target does not require
        # authentication for the discovery, so leave the credentials unset.
        if discovery_password:
            portal_vals["username"] = user_name
            portal_vals["password"] = discovery_password
        tc.dialog_set_vals(portal_vals)
        tc.dialog_apply()

        # The dialog closes and a new dialog opens but we can't get
        # between that, so we just wait for the new fields to
        # appear.
        tc.browser.wait_visible(tc.dialog_field("target"))
        tc.browser.wait_in_text(tc.dialog_field("target"), target_iqn)
        tc.dialog_apply()

        # Login will fail and a new dialog opens
        tc.browser.wait_visible(tc.dialog_field("username"))
        if discovery_password:
            # With discovery authentication the login credentials are pre-filled
            # from the discovery, only the password differs for the login.
            tc.dialog_wait_val("username", user_name)
            tc.dialog_wait_val("password", discovery_password)
            tc.dialog_set_val("password", auth_password)
        else:
            # Without discovery authentication the login credentials are empty
            # and have to be filled in.
            tc.dialog_set_val("username", user_name)
            tc.dialog_set_val("password", auth_password)
        tc.dialog_apply()
        tc.dialog_wait_close()

        storage.exit_cockpit_storage()

    def attach_disk(self, browser,
                    initiator_iqn, target_iqn,
                    user_name, discovery_password, auth_password):
        """Attach the iSCSI disk using the anaconda-webui dialog

        Pass an empty discovery_password or auth_password for a target set up
        with discovery_auth=False or login_auth=False, the credentials of the
        respective dialog are left unset then.
        """
        discover = ISCSIDiscoverDialog(
            browser, initiator_iqn, self.target_ip, user_name, discovery_password
        )
        discover.open()
        discover.fill()
        discover.submit()
        discover.check_available_targets([target_iqn])
        discover.login(target_iqn)

        login = ISCSILoginDialog(browser, target_iqn, user_name, auth_password)
        login.fill()
        login.submit()

    def attach_disk_with_retries(self, browser,
                                 initiator_iqn, target_iqn,
                                 user_name, discovery_password, auth_password):
        """Attach the iSCSI disk using the anaconda-webui dialog, retrying failed steps

        This is a variant of attach_disk which exercises the error
        handling of both dialogs:

        1. Start with a wrong discovery password and without setting the
           initiator name (which does not match the ACL of the target yet).
        2. Fix the discovery password and discover the target.
        3. Try to log in with a wrong password.
        4. Try to log in with the correct password, which still fails because
           the initiator is not authorized by the target.
        5. Go back to the discovery dialog, set the initiator name and
           discover the target again.
        6. Try to log in with a wrong password.
        7. Log in with the correct credentials.
        """
        discover = ISCSIDiscoverDialog(
            browser, None, self.target_ip, user_name, discovery_password
        )
        discover.open()

        # The dialog fills in the current initiator name asynchronously, wait
        # for it so the first discovery really uses the installer's initiator.
        browser.wait_not_val(f"#{discover.idPrefix}-initiator-name", "")

        # 1. Keep the installer's initiator name and use a wrong password.
        discover.fill()
        browser.set_input_text(f"#{discover.idPrefix}-discovery-password", "wrong-password")
        discover.submit(xfail=ISCSI_DISCOVERY_AUTH_ERROR)

        # 2. Fix the discovery password, the target can be discovered now.
        browser.set_input_text(f"#{discover.idPrefix}-discovery-password", discovery_password)
        discover.submit()
        discover.check_available_targets([target_iqn])
        discover.login(target_iqn)

        login = ISCSILoginDialog(browser, target_iqn, user_name, auth_password)

        # 3. Wrong login password.
        browser.set_input_text(f"#{login.idPrefix}-chap-username", user_name)
        browser.set_input_text(f"#{login.idPrefix}-chap-password", "wrong-password")
        login.submit(xfail=ISCSI_LOGIN_AUTH_ERROR)

        # 4. Correct password, but the initiator is not in the ACL of the
        # target, so the login is still rejected.
        browser.set_input_text(f"#{login.idPrefix}-chap-password", auth_password)
        login.submit(xfail=ISCSI_LOGIN_AUTH_ERROR)

        # 5. The initiator name is set when the discovery is started, so go
        # back to the discovery dialog, set it and discover the target again.
        login.cancel()
        browser.set_input_text(f"#{discover.idPrefix}-initiator-name", initiator_iqn)
        discover.submit()
        discover.check_available_targets([target_iqn])
        discover.login(target_iqn)

        # 6. Wrong login password.
        browser.set_input_text(f"#{login.idPrefix}-chap-username", user_name)
        browser.set_input_text(f"#{login.idPrefix}-chap-password", "wrong-password")
        login.submit(xfail=ISCSI_LOGIN_AUTH_ERROR)

        # 7. The login with the correct credentials succeeds.
        browser.set_input_text(f"#{login.idPrefix}-chap-password", auth_password)
        login.submit()

    def cockpit_create_localdisk_partitions(self, test_case, local_disk, root=True):
        """Create the bootloader partitions on the local disk

        The root partition is created as well, unless 'root' is False, which is
        the case when the root filesystem is put on the iSCSI disk.
        """
        tc = test_case

        tc.click_dropdown(tc.card_row("Storage", name=local_disk), "Create partition table")
        tc.dialog({"type": "gpt"})

        tc.click_card_row("Storage", name=local_disk)
        tc.click_dropdown(tc.card_row("GPT partitions", 1), "Create partition")
        tc.dialog({"size": 524, "type": "efi", "mount_point": "/boot/efi"})
        tc.click_dropdown(tc.card_row("GPT partitions", 2), "Create partition")
        tc.dialog({"size": 1070, "type": "ext4", "mount_point": "/boot"})
        if root:
            tc.click_dropdown(tc.card_row("GPT partitions", 3), "Create partition")
            tc.dialog({"type": "xfs", "mount_point": "/"})

        tc.browser.click(tc.card_parent_link())

    def create_iscsi_partition(self, test_case, device, mount_point, fs_type="xfs"):
        """Create a partition with the given mount point on the iSCSI disk

        Expects to be in the Cockpit storage iframe on the overview page and
        returns back to it.
        """
        tc = test_case

        tc.click_dropdown(tc.card_row("Storage", name=device), "Create partition table")
        tc.dialog({"type": "gpt"})

        # Do the partitioning on the page of the disk itself, the row indexes in
        # the overview depend on the number of the devices and their names.
        tc.click_card_row("Storage", name=device)
        tc.click_dropdown(tc.card_row("GPT partitions", 1), "Create partition")
        # Creating the filesystem on the network attached device takes longer
        with tc.browser.wait_timeout(120):
            tc.dialog({"type": fs_type, "mount_point": mount_point})

        # Return to the overview
        tc.browser.click(tc.card_parent_link())
        tc.browser.click(tc.card_parent_link())

        tc.browser.wait_in_text(
            tc.card_row_col("Storage", row_name=f"{device}1", col_index=4),
            mount_point)

    def write_initiator_config(self, root="/mnt/sysroot"):
        """Copy the iSCSI configuration of the installer to the installed system

        This is what blivet's iscsi.write() does at the end of the installation.
        It is skipped for a disk attached outside of blivet (in Cockpit storage),
        so the installed system would not know about the node and could not
        connect to the target on boot.
        """
        self.client.execute(f"""set -eu
            if [ -d /var/lib/iscsi ]; then
                rm -rf {root}/var/lib/iscsi
                cp -a /var/lib/iscsi {root}/var/lib/iscsi
            fi
            mkdir -p -m 0755 {root}/etc/iscsi
            cp -a {INITIATOR_FILE} {root}{INITIATOR_FILE}
            # 'cp -a' copies the SELinux labels too and /var/lib/iscsi of the
            # installer runtime is labeled 'mock_var_lib_t' (the runtime image is
            # built in mock). iscsid is not allowed to read the node database
            # with such a label ("iscsiadm: No records found" on boot), so
            # relabel the copied files according to the installed system.
            chroot {root} restorecon -R /etc/iscsi /var/lib/iscsi""")

    def fixup_node_startup(self, root="/mnt/sysroot"):
        """Set node.startup to 'automatic' in the installed system's node database

        For a disk attached through the backend iSCSI module the installer writes
        the node database with node.startup set to 'onboot', while targets attached
        in Cockpit storage get the expected 'automatic' value. Rewrite it so the
        installed system connects to the target on boot as expected.
        """
        self.client.execute(f"""set -eu
            for node in {root}/var/lib/iscsi/nodes/*/*/default; do
                [ -f "$node" ] || continue
                sed -i 's/^node.startup = onboot$/node.startup = automatic/' "$node"
            done""")


class ISCSIDiscoverDialog():
    """Page object for the anaconda-webui iSCSI discovery dialog"""

    idPrefix = "add-iscsi-target-dialog"

    def __init__(self, browser, initiator_iqn=None, address=None, username=None, password=None):
        self.address = address
        self.browser = browser
        self.initiator_iqn = initiator_iqn
        self.password = password
        self.username = username

    def open(self):
        self.browser.click("#configure-specialized-disks-button")
        self.browser.click(f"#{self.idPrefix}-button")
        self.browser.wait_visible(f"#{self.idPrefix}-discover-modal")

    def cancel(self):
        # The login dialog uses the same id for its cancel button, scope the
        # selector to the discovery modal.
        modal = f"#{self.idPrefix}-discover-modal"
        self.browser.click(f"{modal} #{self.idPrefix}-cancel")
        self.browser.wait_not_present(modal)

    def fill(self):
        if self.initiator_iqn:
            self.browser.set_input_text(f"#{self.idPrefix}-initiator-name", self.initiator_iqn)
        self.browser.set_input_text(f"#{self.idPrefix}-target-ip-address", self.address)
        # An empty discovery password means the target does not require
        # authentication for the discovery, so leave the credentials unset.
        if self.password:
            self.browser.set_input_text(f"#{self.idPrefix}-discovery-username", self.username)
            self.browser.set_input_text(f"#{self.idPrefix}-discovery-password", self.password)

    def submit(self, xfail=None):
        modal = f"#{self.idPrefix}-discover-modal"
        button = f"{modal} #{self.idPrefix}-discover"
        targets = f"{modal} #{self.idPrefix}-available-targets"

        self.browser.click(button)

        if xfail:
            self.browser.wait_in_text(f"{modal} #{self.idPrefix}-error", xfail)
        else:
            # The targets of a previous discovery are removed when a new
            # discovery starts, so this only matches the results of the
            # discovery started above.
            self.browser.wait_visible(targets)

    def check_available_targets(self, targets):
        for idx, target in enumerate(targets):
            self.browser.wait_in_text(
                f"#{self.idPrefix}-available-target-{idx}-name",
                target
            )

    def _target_index(self, target):
        # Discovered targets get stable index based ids. Find the index of the
        # target with the given name. IQNs contain dots and colons, so they can't
        # be matched reliably with the ':contains()' pseudo-selector.
        # The caller is expected to have waited for the target to be present
        # (eg. via check_available_targets).
        idx = 0
        while self.browser.is_present(f"#{self.idPrefix}-available-target-{idx}-name"):
            if target in self.browser.text(f"#{self.idPrefix}-available-target-{idx}-name"):
                return idx
            idx += 1
        raise Error(f"Discovered target {target} not found")

    def login(self, target):
        self.browser.wait_visible(f"#{self.idPrefix}-available-target-0-name")
        idx = self._target_index(target)
        self.browser.click(f"#{self.idPrefix}-available-target-{idx}-login")
        self.browser.wait_visible(f"#{self.idPrefix}-login-modal")


class ISCSILoginDialog():
    """Page object for the anaconda-webui iSCSI login dialog"""

    idPrefix = "add-iscsi-target-dialog"

    def __init__(self, browser, target, username, password):
        self.browser = browser
        self.password = password
        self.target = target
        self.username = username

    def cancel(self):
        modal = f"#{self.idPrefix}-login-modal"
        self.browser.click(f"{modal} #{self.idPrefix}-cancel")
        self.browser.wait_not_present(modal)

    def fill(self):
        # An empty password means the target does not require authentication
        # for the login, so leave the credentials unset.
        if self.password:
            self.browser.set_input_text(f"#{self.idPrefix}-chap-username", self.username)
            self.browser.set_input_text(f"#{self.idPrefix}-chap-password", self.password)

    def submit(self, xfail=None):
        modal = f"#{self.idPrefix}-login-modal"
        self.browser.click(f"{modal} #{self.idPrefix}-login")
        if xfail:
            self.browser.wait_in_text(f"{modal} #{self.idPrefix}-error", xfail)
        else:
            # The login triggers a devices rescan, which can take a while on a
            # network attached device, before both dialogs close.
            with self.browser.wait_timeout(120):
                self.browser.wait_not_present(modal)
                self.browser.wait_not_present(f"#{self.idPrefix}-discover-modal")
