# Copyright (C) 2026 Red Hat, Inc.
# SPDX-License-Identifier: LGPL-2.1-or-later

import os
import sys

from testlib import Error, wait  # pylint: disable=import-error

HELPERS_DIR = os.path.dirname(__file__)
sys.path.append(HELPERS_DIR)

# Ethernet MACs of the dedicated point-to-point NICs of the two machines. The
# software FCoE WWPNs are derived from the MAC addresses, so the values must be
# unique and must not collide with the MACs allocated by the test framework.
INSTALLER_MAC = "52:54:01:f0:00:01"
TARGET_MAC = "52:54:01:f0:00:02"

# Directory for the backing files of the 'fileio' backstores on the target
# machine. The files are sparse, so only the data actually written to the
# exported disk takes space.
BACKSTORE_DIR = "/var/tmp"


def wwpn_from_mac(mac):
    """Return the WWPN which the software FCoE stack derives from a MAC

    The fcoe driver computes the WWPN as 0x2000 followed by the 48 bit MAC
    address, see fcoe_wwn_from_mac().
    """
    return "2000" + mac.replace(":", "").lower()


def colonize_wwn(wwpn):
    """Return a 64 bit WWPN in the colon-separated form used by LIO"""
    return ":".join(wwpn[i:i + 2] for i in range(0, 16, 2))


def fcoe_provision(image="fedora-rawhide", memory_mb=1024, **server_options):
    """Machines required by an FCoE test

    Both the installer and the target get a dedicated point-to-point NIC whose
    QEMU socket netdev is wired up by the test framework, see
    MachineCase.new_machine() in the test. The target runs a regular OS so that
    it can export a LUN using the kernel target.
    """
    return {
        "0": {"fcoe_netdev": True},
        "fcoe-target": {
            "fcoe_netdev": True,
            "image": image,
            "memory_mb": memory_mb,
            "inherit_machine_class": False,
            **server_options
        }
    }


def fcoe_netdev_params(test_case, installer):
    """Return the QEMU socket netdev parameters for one side of the FCoE link

    A socket netdev with a fixed peer/local UDP port pair gives the two
    machines a private L2 segment. The shared multicast NIC of the test
    framework cannot be used for VN2VN, because QEMU loops multicast frames
    back to the sender, which makes each port receive its own frames.
    """
    if not hasattr(test_case, "_fcoe_ports"):
        base = test_case.network.network
        test_case._fcoe_ports = (base + 1, base + 2)

    installer_port, target_port = test_case._fcoe_ports
    if installer:
        return {
            "mac": INSTALLER_MAC,
            "local_port": installer_port,
            "peer_port": target_port,
        }

    return {
        "mac": TARGET_MAC,
        "local_port": target_port,
        "peer_port": installer_port,
    }


FCOE_TARGET_NET_XML = """
    <qemu:arg value='-netdev'/>
    <qemu:arg value='socket,udp=127.0.0.1:{peer_port},localaddr=127.0.0.1:{local_port},id=fcoe0'/>
    <qemu:arg value='-device'/>
    <qemu:arg value='virtio-net-pci,netdev=fcoe0,mac={mac},bus=pci.0,addr=0x17'/>
"""


def get_nic_name(machine, mac):
    """Return the name of the interface with the given MAC address"""
    def find():
        for line in machine.execute("ip -o link").splitlines():
            if f"link/ether {mac.lower()}" in line.lower():
                return line.split(":")[1].strip()
        return None

    return wait(find, msg=f"Waiting for the NIC with MAC {mac} to appear")


class StorageFCoEHelpers():
    """Helpers for the FCoE tests: target setup and installer UI interaction

    The target machine runs a kernel target exporting a single LUN over a VN2VN
    FCoE link. The installer machine is the initiator and attaches the disk
    using the anaconda-webui dialog::

        class TestStorageFCoE(anacondalib.VirtInstallMachineCase, StorageCase):
            provision = fcoe_provision()

            def testAttachFCoEDisk(self):
                fcoe = StorageFCoEHelpers(self.machines["fcoe-target"], m)
                fcoe.setup_target()
                nic = fcoe.setup_installer()
                fcoe.attach_disk(self.browser, nic)
    """

    def __init__(self, server=None, client=None):
        self.server = server
        self.client = client

    def setup_target(self, size="400M"):
        """Export a single LUN from the target machine over VN2VN FCoE

        The LUN has to be created before the ACL, targetcli auto-maps the
        existing LUNs to a newly created ACL by default.
        """
        if not self.server:
            raise Error("An FCoE target machine is required")

        nic = get_nic_name(self.server, TARGET_MAC)

        self.server.execute(f"""
            systemctl stop firewalld || true
            ip link set {nic} up
            # tcm_fc has to be loaded before the lport is created so that the
            # VN2VN claim advertises FC-4 target capability.
            modprobe tcm_fc
            modprobe fcoe
            echo {nic} > /sys/module/libfcoe/parameters/create_vn2vn""")

        wwpn = self.wait_target_port()

        backstore = "fcoe-disk"
        target = f"naa.{wwpn}"
        # tcm_fc has a single implicit TPG, which targetcli exposes flattened:
        # the luns and acls live directly below the target.
        self.server.execute(f"""
            export TERM=dumb
            targetcli /backstores/fileio create name={backstore} size={size} \
                file_or_dev={BACKSTORE_DIR}/{backstore}.img sparse=true
            targetcli /tcm_fc create {target}
            targetcli /tcm_fc/{target}/luns create /backstores/fileio/{backstore}
            targetcli /tcm_fc/{target}/acls create \
                {colonize_wwn(wwpn_from_mac(INSTALLER_MAC))}""")

    def wait_target_port(self):
        """Wait for the target lport to come online and return its WWPN"""
        expected = wwpn_from_mac(TARGET_MAC)

        def find():
            out = self.server.execute("""
                for host in /sys/class/fc_host/host*; do
                    [ -e "$host/port_name" ] || continue
                    echo "$(cat "$host/port_name") $(cat "$host/port_state")"
                done""")
            for line in out.splitlines():
                fields = line.split()
                if len(fields) == 2 and fields[1] == "Online":
                    return fields[0]

            return None

        port_name = wait(find, msg="Waiting for the target FCoE port to come online",
                         tries=120)
        wwpn = port_name.removeprefix("0x").lower()
        if wwpn != expected:
            raise Error(f"Unexpected target WWPN {port_name}, expected 0x{expected}")

        return wwpn

    def setup_installer(self):
        """Prepare the installer NIC and return its name

        The FCoE mode is read by blivet from the /etc/fcoe/cfg-ethx template
        and anaconda never passes a mode itself, so the template has to request
        VN2VN explicitly. Neither DCB nor auto VLAN are used on the
        point-to-point link.
        """
        if not self.client:
            raise Error("An installer machine is required")

        nic = get_nic_name(self.client, INSTALLER_MAC)

        # The kernel has to see the link up before fcoemon creates the lport.
        # Bring the interface up through NetworkManager so it stays up, the
        # point-to-point link does not need any IP configuration.
        self.client.execute(f"""
            nmcli device set {nic} managed yes || true
            nmcli connection add type ethernet ifname {nic} con-name fcoe-test \
                ipv4.method disabled ipv6.method disabled || true
            nmcli connection up fcoe-test || true
            ip link set {nic} up
            mkdir -p /etc/fcoe
            printf 'FCOE_ENABLE="yes"\\nDCB_REQUIRED="yes"\\nAUTO_VLAN="yes"\\nMODE="vn2vn"\\n' \
                > /etc/fcoe/cfg-ethx
            # Make fcoemon use the legacy module parameter interface.  The
            # /sys/bus/fcoe ctlr mode attribute only matches the kernel's
            # capitalized "VN2VN", but fcoemon writes lowercase "vn2vn".  The
            # rejected write is silently ignored and the port stays in Fabric
            # mode, so create it as VN2VN through create_vn2vn instead.
            # The shipped unit passes a literal $DEBUG/$SYSLOG (systemd does
            # not expand $VAR inside a word), so pass the arguments directly.
            mkdir -p /etc/systemd/system/fcoe.service.d
            printf '[Service]\\nExecStart=\\nExecStart=/usr/sbin/fcoemon --foreground --debug=yes --syslog=yes --legacy\\n' \
                > /etc/systemd/system/fcoe.service.d/fcoe-test.conf
            systemctl daemon-reload""")

        return nic

    def attach_disk(self, browser, nic):
        """Attach the FCoE disk using the anaconda-webui dialog"""
        dialog = FCOEDiscoverDialog(browser, nic)
        dialog.open()
        dialog.fill()
        dialog.submit()

    def get_device_node(self):
        """Return the kernel device node (eg. 'sda') of the attached FCoE disk

        The device shows up asynchronously after the discovery and its name
        depends on the probing order, so it has to be looked up at runtime.
        """
        def find():
            out = self.client.execute("lsblk --scsi --noheadings --output NAME,VENDOR")
            for line in out.splitlines():
                fields = line.split()
                if len(fields) >= 2 and fields[1] == "LIO-ORG":
                    return fields[0]
            return None

        return wait(find, msg="Waiting for the FCoE disk to appear", tries=120)


class FCOEDiscoverDialog():
    """Page object for the anaconda-webui FCoE dialog"""

    idPrefix = "add-fcoe-target-dialog"

    def __init__(self, browser, nic, auto_vlan=False):
        self.browser = browser
        self.nic = nic
        self.auto_vlan = auto_vlan

    def open(self):
        self.browser.click("#configure-specialized-disks-button")
        self.browser.click(f"#{self.idPrefix}-button")
        self.browser.wait_visible(f"#{self.idPrefix}-discover-modal")

    def fill(self):
        # Select the dedicated FCoE NIC explicitly, the default is the first
        # Ethernet device of the installer.
        self.browser.click(f"#{self.idPrefix}-nic-toggle")
        self.browser.click(f'[id="{self.idPrefix}-nic-{self.nic}"]')
        # Auto VLAN is on by default, but the VN2VN link does not use it.
        self.browser.set_checked(f"#{self.idPrefix}-auto-vlan", self.auto_vlan)

    def submit(self, timeout=180):
        modal = f"#{self.idPrefix}-discover-modal"
        self.browser.click(f"{modal} #{self.idPrefix}-discover")
        # The discovery restarts the fcoe service, which waits for the lport to
        # stabilize, and then rescans the storage devices.
        with self.browser.wait_timeout(timeout):
            self.browser.wait_not_present(modal)
