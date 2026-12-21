lang en_US.UTF-8
timezone --utc Etc/UTC
bootloader --timeout=1

mount /dev/vda1 /boot/efi
mount /dev/vda2 /boot
mount /dev/vda3 / --reformat=xfs
mount /dev/vda4 none

rootpw testcase
user --name=tester --gecos="Test User" --groups=wheel

%packages
@^workstation-product-environment
%end
