
Installation Flow Overview
==========================

This document describes the step-by-step process for installing the system using the Web UI.

1. **Welcome**
2. **Network**
3. **Subscription**
4. **Date and time**
5. **Installation source**
6. **Software selection**
7. **Installation method**
8. **Storage configuration**
9. **Create Account**
10. **Review and install**
11. **Installation progress**

Detailed Step Descriptions
=============================

1. Welcome
----------

Select the language & keyboard to use during installation and for the target system.

2. Network
----------

Configure network connections for the system.

3. Subscription
---------------

Register the system with Red Hat Subscription Manager.

4. Date and time
----------------

Configure your system's timezone, date, and time settings. You can also set up network time synchronization.

5. Installation source
----------------------

Configure the installation source for package downloads.

6. Software selection
---------------------

Select packages to install by choosing a base environment.

7. Installation method
----------------------

Choose the target device(s) for the installation and the partitioning scenario.


Storage Partitioning Scenarios
^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^

The Web UI installer provides several storage partitioning scenarios to accommodate different installation needs:

.. figure:: images/storage-scenario-overview.png
   :width: 500px
   :alt: Storage scenarios overview interface

**Use entire disk**

Completely erases all data on the selected disks and automatically creates a new partition layout. Use this for clean installations when you do not need to preserve any existing data.

**Mount point assignment**

Allows you to manually assign mount points to specific devices for complete control over the partition layout. Use this if you have custom storage requirements or want to reuse existing partitions selectively.

.. figure:: images/storage-scenario-mount-point-mapping.png
   :width: 500px
   :alt: Mount point assignment scenario interface

**Reinstall Fedora**

Reinstalls Fedora while preserving your existing home directory and user data. Use when you want to refresh your Fedora installation while keeping all your personal files and settings. This option only appears when exactly one existing Fedora system is detected and the system has only the default mount points.

**Use configured storage**


.. figure:: images/storage-scenario-use-configured-storage.png
   :width: 500px
   :alt: Use configured storage scenario interface

**Use free space**

Installs using only unallocated free space, preserving existing partitions and data. Use when you want to dual-boot with existing operating systems. This option only appears when existing partitions are detected on the selected disks.

8. Storage configuration
------------------------

Automatic partitioning configuration, disk encryption, and storage options, or manual mount point mapping for advanced storage setups.

9. Create Account
-----------------

Set up user accounts and administrator passwords for your system.

10. Review and install
----------------------

Review your installation settings and start the installation process.

11. Installation progress
-------------------------

Monitor the installation progress and completion.

