#!/bin/sh
# Install the pinned AVEVA RVM reader for this user or a container stage.
set -eu
prefix=${1:-"$HOME/.local"}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
git -C "$work" init -q
git -C "$work" fetch -q --depth=1 https://github.com/cdyk/rvmparser.git 0121659c8b5c56588af7c2f1209d6d8312dfd2b7
git -C "$work" checkout -q --detach FETCH_HEAD
git -C "$work" submodule update --init --depth=1
make -C "$work/make" objdir
make -C "$work/make" -j2 'CXX=c++ -include stddef.h -include cstdint'
install -d "$prefix/bin" "$prefix/share/doc/rvmparser"
install -m755 "$work/make/rvmparser" "$prefix/bin/rvmparser"
install -m644 "$work/LICENSE" "$prefix/share/doc/rvmparser/LICENSE"
install -m644 "$work/libs/libtess2/LICENSE.txt" "$prefix/share/doc/rvmparser/libtess2-LICENSE.txt"
install -m644 "$work/libs/rapidjson/license.txt" "$prefix/share/doc/rvmparser/rapidjson-license.txt"
