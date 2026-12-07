:Type: Storage
:Summary: Add bootloader option to the Installation method page

:Description:
    On supported package-based Fedora UEFI installations, the **Installation
    method** page now offers a **Boot loader** choice (with GRUB as default).
    Selecting systemd-boot requests a 2 GB EFI System Partition instead of a
    separate ``/boot`` partition during automatic partitioning. An existing
    EFI System Partition must be at least 1 GB to be reused.

:Links:
    - https://anaconda-installer.readthedocs.io/en/latest/user-guide/boot-options.html#inst-sdboot
