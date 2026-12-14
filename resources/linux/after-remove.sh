#!/bin/bash

# Runs as root after the .deb or .rpm is removed, and also during upgrades.
#
# The removal steps are electron-builder's own after-remove script
# (app-builder-lib/templates/linux/after-remove.tpl), plus taking the
# hardware-wallet udev rules back out. Setting afterRemove replaces that
# default rather than adding to it. electron-builder fills in the dollar-brace
# names below when it builds the package, and refuses any it doesn't know, so
# plain shell variables here are written without braces.
#
# During an upgrade this script runs for the old version too: dpkg passes
# "upgrade", rpm passes the number of versions still installed (1 or more),
# and on rpm it runs after the new version's after-install. Undoing anything
# then would take away what the new version just set up, so stop here.
case "$1" in
  upgrade|failed-upgrade|abort-upgrade|[1-9]*) exit 0 ;;
esac

# Delete the link to the binary
# update-alternatives --remove <name> <path>: 'path' must be the registered alternative binary,
# not the generic symlink — see https://man7.org/linux/man-pages/man1/update-alternatives.1.html
if type update-alternatives >/dev/null 2>&1; then
    update-alternatives --remove '${executable}' '/opt/${sanitizedProductName}/${executable}'
else
    rm -f '/usr/bin/${executable}'
fi

APPARMOR_PROFILE_DEST='/etc/apparmor.d/${executable}'

# Remove and unload apparmor profile.
if [ -f "$APPARMOR_PROFILE_DEST" ]; then
  # Unload the profile from the running kernel before deleting the file so the
  # policy is not left enforced until the next reboot.  Mirror the chroot guard
  # used in the after-install script — live AppArmor operations are not
  # meaningful inside a chroot.
  # https://wiki.debian.org/AppArmor/HowToUse
  if apparmor_status --enabled > /dev/null 2>&1; then
    if ! { [ -x '/usr/bin/ischroot' ] && /usr/bin/ischroot; } && hash apparmor_parser 2>/dev/null; then
      apparmor_parser --remove "$APPARMOR_PROFILE_DEST" || true
    fi
  fi
  rm -f "$APPARMOR_PROFILE_DEST"
fi

# Hardware wallets: take out the udev rules the after-install script added.
# Best effort, as there.
UDEV_RULES_TARGET='/etc/udev/rules.d/51-goldfelty-hw.rules'
if [ -f "$UDEV_RULES_TARGET" ]; then
  rm -f "$UDEV_RULES_TARGET"
  if hash udevadm 2>/dev/null; then
    udevadm control --reload-rules > /dev/null 2>&1 || true
  fi
fi

exit 0
