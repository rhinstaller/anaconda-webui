# Copyright (C) 2023  Red Hat, Inc.
# SPDX-License-Identifier: LGPL-2.1-or-later


# build.js ran in non-watch mode
DIST_TEST=runtime-npm-modules.txt
PACKAGE_NAME := $(shell awk '/"name":/ {gsub(/[",]/, "", $$2); print $$2}' package.json)
RPM_NAME := $(PACKAGE_NAME)
VERSION := $(shell T=$$(git describe 2>/dev/null) || T=1; echo $$T | tr '-' '.')
TARFILE=$(RPM_NAME)-$(VERSION).tar.xz
NODE_CACHE=$(RPM_NAME)-node-$(VERSION).tar.xz
SPEC=$(RPM_NAME).spec
# one example file in pkg/lib to check if it was already checked out
COCKPIT_REPO_STAMP=pkg/lib/cockpit-po-plugin.js
# stamp file to check if/when npm install ran
NODE_MODULES_TEST=package-lock.json

ifeq ($(TEST_OS),)
    ifdef TEST_COMPOSE
        ifneq ($(findstring Rawhide,$(TEST_COMPOSE)),)
            TEST_OS=fedora-rawhide-boot
        else
            TEST_OS=fedora-$(word 2,$(subst -, ,$(TEST_COMPOSE)))-boot
        endif
    else
        TEST_OS=fedora-rawhide-boot
    endif
endif

BASE_OS=$(word 1,$(subst -, ,$(TEST_OS)))
RELEASE=$(word 2,$(subst -, ,$(TEST_OS)))

# common arguments for tar, mostly to make the generated tarballs reproducible
TAR_ARGS = --sort=name --mtime "@$(shell git show --no-patch --format='%at')" --mode=go=rX,u+rw,a-s --numeric-owner --owner=0 --group=0

# Anaconda specific variables
ifeq ($(TEST_OS),)
PAYLOAD=fedora-rawhide-anaconda-payload
else
VARIANT=$(shell echo $(TEST_OS) | sed 's/-boot//')
PAYLOAD=$(VARIANT)-anaconda-payload
endif

GITHUB_BASE=rhinstaller/anaconda-webui
UPDATES_IMG=updates.img
TEST_LIVE_OS=fedora-rawhide-live-boot

export GITHUB_BASE
export TEST_OS
export TEST_CUSTOM_ISO
export TEST_SCENARIO
export TEST_COMPOSE

# Run a command in the anaconda-webui toolbox, or directly if already in a container
define toolbox_run
	@if [ -e /run/.containerenv ] || [ -e /.dockerenv ]; then \
		$(1); \
	else \
		if ! podman container exists anaconda-webui; then \
			toolbox create --image ghcr.io/cockpit-project/tasks -c anaconda-webui; \
		fi; \
		toolbox run --container anaconda-webui env $$(env | grep '^TEST_') $(1); \
	fi
endef

#
# i18n
#

LINGUAS=$(basename $(notdir $(wildcard po/*.po)))

po/$(PACKAGE_NAME).js.pot:
	xgettext --default-domain=$(PACKAGE_NAME) --output=$@ --language=C --keyword= \
		--keyword=_:1,1t --keyword=_:1c,2,2t --keyword=C_:1c,2 \
		--keyword=N_ --keyword=NC_:1c,2 \
		--keyword=gettext:1,1t --keyword=gettext:1c,2,2t \
		--keyword=ngettext:1,2,3t --keyword=ngettext:1c,2,3,4t \
		--keyword=gettextCatalog.getString:1,3c --keyword=gettextCatalog.getPlural:2,3,4c \
		--from-code=UTF-8 $$(find src/ -name '*.js' -o -name '*.jsx')

po/$(PACKAGE_NAME).html.pot: $(COCKPIT_REPO_STAMP)
	pkg/lib/html2po -o $@ $$(find src -name '*.html')

po/$(PACKAGE_NAME).manifest.pot: $(COCKPIT_REPO_STAMP)
	pkg/lib/manifest2po src/manifest.json -o $@

po/$(PACKAGE_NAME).pot: po/$(PACKAGE_NAME).html.pot po/$(PACKAGE_NAME).js.pot po/$(PACKAGE_NAME).manifest.pot
	msgcat --sort-output --output-file=$@ $^

po/LINGUAS:
	echo $(LINGUAS) | tr ' ' '\n' > $@

#
# Build/Install/dist
#
all: $(DIST_TEST)

dist_libexec_SCRIPTS = webui-desktop browser-ext gnome-control-center-ext
# makes sure it gets built as part of `make` and `make dist`
dist_noinst_DATA = \
	$(DIST_TEST) \
	$(COCKPIT_REPO_STAMP) \
	package-lock.json \
	package.json \
	build.js

VERSION.txt:
	echo "$(VERSION)" > $@

$(SPEC): packaging/$(SPEC).in $(DIST_TEST)
	provides=$$(awk '{print "Provides: bundled(npm(" $$1 ")) = " $$2}' runtime-npm-modules.txt); \
	awk -v p="$$provides" '{gsub(/%{VERSION}/, "$(VERSION)"); gsub(/%{NPM_PROVIDES}/, p)}1' $< > $@

$(DIST_TEST): $(COCKPIT_REPO_STAMP) $(shell find src/ -type f) package.json build.js
	$(MAKE) VERSION.txt && \
	$(MAKE) package-lock.json && \
	./build.js

watch: VERSION.txt
	rm -f dist/*
	NODE_ENV=$(NODE_ENV) ESBUILD_WATCH=true ./build.js

rsync:
	RSYNC=$${RSYNC:-test-updates} make watch

# Generate comprehensive installation documentation (includes steps and storage scenarios)
# NOTE: Run this and commit changes when modifying UI components - CI will check if docs are current
.PHONY: docs
docs:
	node docs/generate-docs.js
	@echo "Installation documentation generated in docs/"

install: $(DIST_TEST) po/LINGUAS
	mkdir -p $(DESTDIR)/usr/share/cockpit/$(PACKAGE_NAME)
	cp -r dist/* $(DESTDIR)/usr/share/cockpit/$(PACKAGE_NAME)
	mkdir -p $(DESTDIR)/usr/share/anaconda
	cp -r firefox-theme $(DESTDIR)/usr/share/anaconda/
	install -D -m 0755 src/scripts/anaconda-webui-opener-firefox $(DESTDIR)/usr/bin/anaconda-webui-opener
	mkdir -p $(DESTDIR)/usr/share/applications
	cp extlinks.desktop $(DESTDIR)/usr/share/applications/
	cp anaconda-gnome-control-center.desktop $(DESTDIR)/usr/share/applications/
	mkdir -p $(DESTDIR)/usr/libexec/anaconda
	cp webui-desktop $(DESTDIR)/usr/libexec/anaconda
	cp browser-ext $(DESTDIR)/usr/libexec/anaconda
	cp gnome-control-center-ext $(DESTDIR)/usr/libexec/anaconda
	cp src/scripts/cockpit-coproc-wrapper.sh $(DESTDIR)/usr/libexec/anaconda/
	cp src/scripts/cockpit-pin-auth $(DESTDIR)/usr/libexec/anaconda/
	cp src/scripts/anaconda-cockpit-conf-merge $(DESTDIR)/usr/libexec/anaconda/
	mkdir -p $(DESTDIR)/usr/lib/systemd/system/
	cp src/systemd/webui-cockpit-ws.service $(DESTDIR)/usr/lib/systemd/system/
	cp src/systemd/cockpit-pin-auth@.service $(DESTDIR)/usr/lib/systemd/system/
	cp src/systemd/cockpit-pin-auth.socket $(DESTDIR)/usr/lib/systemd/system/
	cp src/systemd/webui-tls-proxy.service $(DESTDIR)/usr/lib/systemd/system/
	cp src/scripts/webui-tls-proxy $(DESTDIR)/usr/libexec/anaconda/
	mkdir -p $(DESTDIR)/etc/anaconda/cockpit/conf.d/
	cp src/config/cockpit/cockpit.conf $(DESTDIR)/etc/anaconda/cockpit/cockpit.conf
	# Staged config, not active by default — webui-desktop copies it to conf.d/ at runtime
	mkdir -p $(DESTDIR)/usr/share/anaconda/cockpit/conf.d/
	cp src/config/cockpit/conf.d/50-remote-auth.conf $(DESTDIR)/usr/share/anaconda/cockpit/conf.d/

dist: $(TARFILE)
	@ls -1 $(TARFILE)

# when building a distribution tarball, call bundler with a 'production' environment
# we don't ship most node_modules for license and compactness reasons, only the ones necessary for running tests
# we ship a pre-built dist/ (so it's not necessary) and ship package-lock.json (so that node_modules/ can be reconstructed if necessary)
$(TARFILE): export NODE_ENV ?= production
$(TARFILE): $(DIST_TEST) $(SPEC)
	tar --xz $(TAR_ARGS) -cf $(TARFILE) --transform 's,^,$(RPM_NAME)/,' \
		--exclude '*.in' --exclude test/reference \
		$$(git ls-files | grep -v node_modules) \
		$(COCKPIT_REPO_FILES) $(NODE_MODULES_TEST) $(DIST_TEST) $(SPEC) VERSION.txt \
		dist/

$(NODE_CACHE): $(NODE_MODULES_TEST)
	rm -rf node_modules/subscription-manager-cockpit/node_modules
	tools/node-modules runtime-tar $(NODE_CACHE)

node-cache: $(NODE_CACHE)

srpm: $(TARFILE) $(NODE_CACHE) $(SPEC)
	rpmbuild -bs \
	  --define "_sourcedir `pwd`" \
	  --define "_srcrpmdir `pwd`" \
	  $(SPEC)

EXTRA_DIST = dist src firefox-theme

# checkout common files from Cockpit repository required to build this project;
# this has no API stability guarantee, so check out a stable tag when you start
# a new project, use the latest release, and update it from time to time
COCKPIT_REPO_FILES = \
	pkg/lib \
	test/common \
	tools/node-modules \
	$(NULL)

COCKPIT_REPO_URL = https://github.com/cockpit-project/cockpit.git
COCKPIT_REPO_COMMIT = 155b02902d3872babfcbd3397223049af3a868aa # 374 + 7 commits

$(COCKPIT_REPO_FILES): $(COCKPIT_REPO_STAMP)
COCKPIT_REPO_TREE = '$(strip $(COCKPIT_REPO_COMMIT))^{tree}'
$(COCKPIT_REPO_STAMP): Makefile
	@git rev-list --quiet --objects $(COCKPIT_REPO_TREE) -- 2>/dev/null || \
	     git fetch --no-tags --no-write-fetch-head --depth=1 $(COCKPIT_REPO_URL) $(COCKPIT_REPO_COMMIT)
	git archive $(COCKPIT_REPO_TREE) -- $(COCKPIT_REPO_FILES) | tar x

.PHONY: codecheck
codecheck: test/common $(NODE_MODULES_TEST)
	test/common/static-code

.PHONY: check
check:
	python3 -m unittest discover -s test/unit -p test_webui_opener.py

# checkout Cockpit's bots for standard test VM images and API to launch them
# must be from main, as only that has current and existing images; but testvm.py API is stable
# support CI testing against a bots change
# Workaround cockpit's expectation for test/images directory. This is not really needed in our case
# as we consume ready ISOs
# https://github.com/cockpit-project/cockpit/blob/main/test/common/testlib.py#L1118
.PHONY: bots
bots: test/common
	test/common/make-bots
	@fetch_head=$$(git -C bots rev-parse --path-format=absolute --git-path FETCH_HEAD); \
	if [ ! -f "$$fetch_head" ] || [ -n "$$(find "$$fetch_head" -mtime +14)" ]; then \
		if [ -t 1 ]; then printf '\033[1;31m'; fi; \
		echo "WARNING: bots may be outdated, consider running 'git -C bots pull --ff-only'"; \
		if [ -t 1 ]; then printf '\033[0m'; fi; \
	fi
	cd test && ln -sf ../bots/images images

live-vm: bots $(UPDATES_IMG)
	./test/webui_testvm.py $(TEST_LIVE_OS)

prepare-test-deps: bots test/common test/reference tmp/$(PAYLOAD) images

tmp/$(PAYLOAD): bots
	bots/image-download $(PAYLOAD)
	@echo "Unpacking $(PAYLOAD) to tmp for local serving"
	@rm -rf tmp/$(PAYLOAD) && mkdir -p tmp/$(PAYLOAD)
	@tar -C tmp/$(PAYLOAD) -xzf bots/images/$(PAYLOAD)
	@echo "Payload unpacked into tmp/$(PAYLOAD)"

.PHONY: images
images: bots
	# Download ISO images for testing a compose
	@if [ -n "$(TEST_COMPOSE)" ]; then \
		test/download-iso "$(TEST_OS)" "$(TEST_COMPOSE)" "$(RELEASE)"; \
	fi
	bots/image-download "$(TEST_OS)"

tmp/rpms:
	$(call toolbox_run, test/fetch-rpms-deps --image=$(VARIANT) --compose=$(TEST_COMPOSE))

# Reuses cached tmp/rpms, payload, and images; fetches them if missing.
# Warns if cached artifacts are older than 7 days.
$(UPDATES_IMG): $(DIST_TEST) tmp/rpms prepare-test-deps
	@if [ -d tmp/rpms ] && [ -n "$$(find tmp/rpms -maxdepth 0 -mtime +7)" ]; then \
		echo "WARNING: tmp/rpms is older than 7 days, consider running 'make clean-test-artifacts'"; \
	fi
	$(call toolbox_run, test/prepare-updates-img)

.PHONY: clean-test-artifacts
clean-test-artifacts:
	rm -rf tmp/rpms tmp/*-anaconda-payload *updates.img

# Download dependency RPMs (cockpit, anaconda-core, udisks) via container.
fetch-rpms:
	test/fetch-rpms

tmp/rpms:
	$(MAKE) fetch-rpms

# Fast updates.img for dev: builds JS + installs files directly, no RPM/VM.
# Set ANACONDA_DIR=~/src/anaconda to also include backend changes.
# Fetches dependency RPMs on first run, then reuses them.
quick-updates.img: $(DIST_TEST) tmp/rpms
	rm -rf updates updates.img
	$(MAKE) install DESTDIR=$$(pwd)/updates
	cd updates && for rpm in ../tmp/rpms/*.rpm; do rpm2cpio "$$rpm" | cpio -idmu 2>/dev/null; done
	if [ -n "$${ANACONDA_DIR}" ]; then \
		tag=$$(cd "$${ANACONDA_DIR}" && git describe --tags --abbrev=0 2>/dev/null) && \
		(cd "$${ANACONDA_DIR}" && ./scripts/makeupdates -t "$$tag") && \
		(cd updates && gzip -dc "$${ANACONDA_DIR}/updates.img" | cpio -idmu 2>/dev/null); \
	fi
	cd updates && find . | cpio -c -o 2>/dev/null | gzip -9 > ../updates.img
	rm -rf updates
	cp updates.img updates-$$(echo $(TEST_OS) | sed 's/-boot//').img
	@ls -lh updates.img updates-$$(echo $(TEST_OS) | sed 's/-boot//').img

test/reference: test/common
	test/common/pixel-tests pull

update-reference-images: test/common test/reference
	test/common/pixel-tests push

# We want tools/node-modules to run every time package-lock.json is requested
# See https://www.gnu.org/software/make/manual/html_node/Force-Targets.html
FORCE:
$(NODE_MODULES_TEST): FORCE tools/node-modules
	tools/node-modules make_package_lock_json

.PHONY: print-test-os
print-test-os:
	@echo $(TEST_OS)

.PHONY: test-compose
test-compose: bots
	bots/tests-trigger --force "-" "${TEST_OS}/compose-${TEST_COMPOSE}"
	bots/tests-trigger --force "-" "${TEST_OS}/bios-compose-${TEST_COMPOSE}"

.PHONY: test-compose-staging
test-compose-staging: bots
	bots/tests-trigger --force "-" "${TEST_OS}/compose-${TEST_COMPOSE}-staging"
	bots/tests-trigger --force "-" "${TEST_OS}/bios-compose-${TEST_COMPOSE}-staging"
