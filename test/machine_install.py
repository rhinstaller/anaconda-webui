#!/usr/bin/python3

# Copyright (C) 2022 Red Hat, Inc.
# SPDX-License-Identifier: LGPL-2.1-or-later

import os
import shlex
import socket
import subprocess
import sys
import tempfile
import time
from tempfile import TemporaryDirectory

WEBUI_TEST_DIR = os.path.dirname(__file__)
ROOT_DIR = os.path.dirname(WEBUI_TEST_DIR)
BOTS_DIR = f'{ROOT_DIR}/bots'

# pylint: disable=environment-modify
sys.path.append(BOTS_DIR)

# pylint: disable=import-error
import libvirt  # type: ignore[import-untyped]
from machine.machine_core import timeout
from machine.testvm import (
    Machine,  # nopep8
    VirtMachine,  # nopep8
)

# This env variable must be always set for anaconda webui tests.
# In the anaconda environment /run/nologin always exists however cockpit test
# suite expects it to not exist
os.environ["TEST_ALLOW_NOLOGIN"] = "true"

# Single source of truth for installer VM RAM (CI scheduler, provision, local runs).
# Cockpit's run-tests defaults nondestructive machines to ~1 GB; Anaconda needs more.
INSTALLER_VM_MEMORY_MB = 4096


class VirtInstallMachine(VirtMachine):
    http_install_server = None
    http_install_port = None
    # Optional dedicated point-to-point NIC for the FCoE tests, set by
    # MachineCase.new_machine() before start() is called.
    fcoe_netdev = None

    def __init__(self, image, **kwargs):
        # From test ``provision`` / ``new_machine``; must not reach Machine.__init__.
        self.kickstart_file_name = kwargs.pop("kickstart_file_name", None)
        self.additional_boot_options = kwargs.pop("additional_boot_options", "")
        self.pause_at_summary = kwargs.pop("pause_at_summary", False)
        self.payload_type = kwargs.pop("payload_type", "liveimg".lower())
        self.remote_pin = kwargs.pop("remote_pin", "")
        self.extra_disks = kwargs.pop("extra_disks", [])
        self.iso = os.path.abspath(image) if os.path.isfile(image) else None
        # Attach a second NIC to the inter-VM network of multi-machine tests
        self.mcast_network = kwargs.pop("mcast_network", False)
        # Always enforce the minimum RAM the installer requires. Covers every entry point the same way:
        # test/run (CI), local test/check-*, and GlobalMachine.reset() which omits memory_mb.
        kwargs["memory_mb"] = max(kwargs.get("memory_mb") or 0, INSTALLER_VM_MEMORY_MB)
        super().__init__(image, **kwargs)

    def _attach_libvirt_domain(self, timeout_sec=120):
        conn = self.virt_connection
        assert conn is not None
        deadline = time.monotonic() + timeout_sec
        while time.monotonic() < deadline:
            try:
                self._domain = conn.lookupByName(self.label)
                return
            except libvirt.libvirtError:
                time.sleep(0.5)
        raise AssertionError(
            f"libvirt domain {self.label!r} did not appear within {timeout_sec}s"
        )

    def _execute(self, cmd):
        return subprocess.check_call(cmd, stderr=subprocess.STDOUT, shell=True)

    def _get_free_port(self, start_port=8000):
        port = start_port
        while True:
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
                if sock.connect_ex(('127.0.0.1', port)) != 0:
                    return port
            port = port + 1

    def _wait_http_server_running(self, port):
        WAIT_HTTP_RUNNING = """
        until curl --insecure --silent --max-time 3 http://localhost:%s >/dev/null; do
            sleep 0.5;
        done;
        """ % (port)
        with timeout.Timeout(seconds=50, error_message="Timeout while waiting for http server to start"):
            self._execute(WAIT_HTTP_RUNNING)

    def _serve_install_http(self):
        """Serve ``ROOT_DIR`` (updates.img, ``test/kickstarts/``, payload tree under ``tmp/``).

        Idempotent: returns the existing port without spawning a second server.
        """
        if self.http_install_server is not None:
            return self.http_install_port
        port = self._get_free_port()
        self.http_install_server = subprocess.Popen([
            "python3", "-m", "http.server", "-d", ROOT_DIR, str(port),
        ])
        self._wait_http_server_running(port)
        self.http_install_port = port
        return port

    def _payload_http_relpath(self, *parts):
        """URL path under the HTTP root for ``self.payload_path``, plus optional extra segments."""
        base = os.path.relpath(self.payload_path, ROOT_DIR).replace(os.sep, "/")
        return "/".join((base, *parts))

    def _payload_source(self):
        """Return liveimg or repo kickstart lines; URLs use the unified install HTTP root."""
        mode = self.payload_type
        port = self._serve_install_http()
        if mode == "liveimg":
            rel = self._payload_http_relpath("liveimg.tar.gz")
            return f'liveimg --url="http://10.0.2.2:{port}/{rel}"'
        if mode == "dnf":
            rel = self._payload_http_relpath("repo")
            return f'repo --name webuitests --baseurl="http://10.0.2.2:{port}/{rel}/"\n'
        raise ValueError(f"Unsupported payload_type value: {mode!r}")

    def _write_interactive_defaults_ks(self, updates_image, updates_image_edited):
        content = self._payload_source()
        defaults_path = "usr/share/anaconda/"
        print("Adding interactive defaults to updates.img")
        with TemporaryDirectory() as tmp_dir:
            os.makedirs(f"{tmp_dir}/{defaults_path}")
            # unpack initrd to the temporary directory
            os.system(f"cd {tmp_dir} && gzip -dc {updates_image} | cpio -idu")
            # add new interactive-defaults.ks (have to be available at start of the installer)
            with open(f"{tmp_dir}/{defaults_path}/interactive-defaults.ks", "wt", encoding="utf-8") as f:
                f.write(content)
            # pack the updates.img again and replace the original one
            os.system(f"cd {tmp_dir} && find . | cpio -c -o | gzip -9cv > {updates_image_edited}")

    def start(self):
        self.is_efi = os.environ.get("TEST_FIRMWARE", "efi") == "efi"
        self.os = os.environ.get("TEST_OS", "fedora-rawhide-boot").split("-boot")[0]

        self.payload_path = os.path.join(ROOT_DIR, f"tmp/{self.os}-anaconda-payload")
        if not os.path.exists(self.payload_path):
            raise FileNotFoundError(f"Missing payload in {self.payload_path}; use 'make payload'.")

        self._serve_install_http()

        update_img_global_file = os.path.join(ROOT_DIR, f"updates-{self.os}.img")
        update_img_file = os.path.join(ROOT_DIR, f"{self.label}-updates.img")
        if not os.path.exists(update_img_global_file):
            raise FileNotFoundError("Missing updates.img file")

        inst_ks_arg = ""
        if not self.is_live():
            # Configure the payload in interactive-defaults.ks
            self._write_interactive_defaults_ks(update_img_global_file, update_img_file)
            if self.kickstart_file_name:
                inst_ks_url = f"http://10.0.2.2:{self.http_install_port}/test/kickstarts/{self.kickstart_file_name}"
                inst_ks_arg = f" inst.ks={inst_ks_url}"
                if self.pause_at_summary:
                    inst_ks_arg += " inst.pauseatsummary"

        # If a file path is given use it directly as the ISO,
        # else if a custom compose is specified use that,
        # else get the image from the bots directory
        if self.iso:
            iso_path = self.iso
        elif compose := os.environ.get("TEST_COMPOSE"):
            iso_path = f"{os.getcwd()}/test/images/{compose}.iso"
        else:
            iso_path = f"{os.getcwd()}/bots/images/{self.image}"
        # edd=off: EDD probing often hangs on virtio/QEMU ("Probing EDD" forever).
        # console=ttyS0: send boot log to file-backed serial when VirtMachine enables console_file.
        # Any console= on the kernel cmdline makes Anaconda default to TUI (argument_parsing.py) and
        # prompt for text vs RDP; inst.graphical forces GUI so the Web UI can start.
        virt_kargs = "edd=off "
        inst_graphical = ""
        if self.console_file:
            virt_kargs += "console=ttyS0 "
            inst_graphical = "inst.graphical "
        extra_args = ""
        if self.is_live():
            # Live install ISO has different directory structure inside
            # that doesn't follow the standard distribution tree directory structure.
            location = f"{iso_path},kernel=images/pxeboot/vmlinuz,initrd=images/pxeboot/initrd.img"

            # Live install ISO will not start automatically without providing correct
            # kernel arguments to load the LiveOS/squashfs.img file as that's where everything is stored.
            volume_id = self.get_volume_id(iso_path)
            extra_args = f"root=live:CDLABEL={volume_id} rd.live.image quiet rhgb"
        else:
            location = iso_path

        # FIXME: Disable SELinux on DNF installation as it needs relabelling other wise ssh logins are prevented
        selinux = "inst.noselinux " if self.payload_type == "dnf" else ""

        boot_arg = "--boot uefi " if self.is_efi else ""
        extra_boot_args = os.environ.get("TEST_EXTRA_BOOT_ARGS", "")
        extra_boot_args_option = f"--extra-args {shlex.quote(extra_boot_args)} " if extra_boot_args else ""
        serial_opt = (
            f"--serial type=file,path={shlex.quote(self.console_file.name)} "
            if self.console_file
            else ""
        )
        auth_method = f"inst.webui.remote.pin={self.remote_pin}" if self.remote_pin else "inst.webui.remote.noauth"

        try:
            disk_args = "--disk=none "
            if self.extra_disks:
                disk_parts = []
                for size_gb in self.extra_disks:
                    fd, path = tempfile.mkstemp(suffix='.qcow2', prefix=f"disk-anaconda-{self.label}-")
                    os.close(fd)
                    os.unlink(path)
                    disk_parts.append(f"--disk path={path},size={size_gb},bus=virtio ")
                disk_args = "".join(disk_parts)

            # The mcast port and the MAC are allocated per test run by bots'
            # VirtNetwork, so parallel test runs get separate segments and
            # never collide.
            mcast_netdev_args = ""
            if self.mcast_network:
                mcast_netdev_args = (
                    "-netdev socket,"
                    f"mcast=230.0.0.1:{self.networking['mcast']},id=mcast0,localaddr=127.0.0.1 "
                    f"-device virtio-net-pci,netdev=mcast0,mac={self.networking['mac']},addr=0x0f "
                )

            # The FCoE link must not use the shared multicast NIC: QEMU loops
            # multicast frames back to the sender, which breaks VN2VN
            # negotiation. A socket netdev with a fixed UDP peer/local port
            # pair gives the two machines a private L2 segment instead.
            fcoe_netdev_args = ""
            if self.fcoe_netdev:
                fcoe_netdev_args = (
                    "-netdev socket,"
                    f"udp=127.0.0.1:{self.fcoe_netdev['peer_port']},"
                    f"localaddr=127.0.0.1:{self.fcoe_netdev['local_port']},id=fcoe0 "
                    f"-device virtio-net-pci,netdev=fcoe0,mac={self.fcoe_netdev['mac']},addr=0x17 "
                )

            self._execute(
                "virt-install "
                "--wait "
                "--connect qemu:///session "
                "--quiet "
                f"{boot_arg} "
                f"--name {self.label} "
                f"--os-variant=detect=on "
                f"--memory {self.memory_mb} "
                "--noautoconsole "
                f"{serial_opt}"
                f"--graphics vnc,listen={self.ssh_address} "
                "--extra-args "
                f"'{virt_kargs}{inst_graphical}inst.sshd inst.webui inst.webui.remote {auth_method} {selinux}{inst_ks_arg} "
                f"{self.additional_boot_options} "
                f"inst.updates=http://10.0.2.2:{self.http_install_port}/"
                f"{self.label}-updates.img' "
                "--network none "
                f"--qemu-commandline="
                "'-netdev user,id=hostnet0,"
                f"hostfwd=tcp:{self.ssh_address}:{self.ssh_port}-:22,"
                f"hostfwd=tcp:{self.web_address}:{self.web_port}-:443 "
                "-device virtio-net-pci,netdev=hostnet0,id=net0,addr=0x16 "
                f"{mcast_netdev_args}{fcoe_netdev_args}' "
                f"--extra-args '{extra_args}' "
                f"{extra_boot_args_option}"
                f"{disk_args}"
                f"--location {location} &"
            )

            self._attach_libvirt_domain()

            # Live install ISO does not have sshd service enabled by default
            # so we can't run any Machine.* methods on it.
            if not self.is_live():
                Machine.wait_boot(self, timeout_sec=300)

                for _ in range(30):
                    try:
                        Machine.execute(self, "journalctl -t anaconda | grep 'anaconda: ui.webui: cockpit web view has been started'")
                        break
                    except subprocess.CalledProcessError:
                        time.sleep(10)
                else:
                    raise AssertionError("Webui initialization did not finish")

                # Symlink /usr/share/cockpit to /usr/local/share/cockpit so that rsync works without killing cockpit-bridge
                Machine.execute(self, "mkdir -p /usr/local/share/cockpit/anaconda-webui && mount --bind /usr/share/cockpit /usr/local/share/cockpit")
        except Exception as e:
            self.print_console_log()
            self.kill()
            raise e

    def _cleanup(self, quick=False):
        super()._cleanup(quick=quick)
        # VirtMachine.kill / wait_poweroff destroy the guest but leave persistent XML (virt-install);
        # undefine so the domain and EFI NVRAM do not accumulate in the session connection.
        self._execute(
            f"virsh -q -c qemu:///session undefine --nvram "
            f"--remove-all-storage {self.label} || true"
        )
        if self.http_install_server:
            self.http_install_server.kill()
            self.http_install_server = None
            self.http_install_port = None

    def is_live(self):
        return "live" in self.image

    def get_volume_id(self, iso_path):
        return subprocess.check_output(fr"isoinfo -d -i {iso_path} |  grep -oP 'Volume id: \K.*'", shell=True).decode(sys.stdout.encoding).strip()
