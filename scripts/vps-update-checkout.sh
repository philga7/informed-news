#!/usr/bin/env bash
# Move the VPS checkout to a release tag (vX.Y.Z), detached. Idempotent.
# Run from the checkout (or set REPO_DIR). Does not restart anything.
set -euo pipefail

if [ "$#" -ne 1 ] || [ -z "$1" ]; then
	echo "usage: scripts/vps-update-checkout.sh TAG" >&2
	exit 2
fi
tag="$1"
cd "${REPO_DIR:-.}"
# git diff lists paths from the checkout root.
cd "$(git rev-parse --show-toplevel)"

# Untracked files (qa.env, .env.bak, postgres.env.bak) live in the checkout on
# purpose. Only tracked changes block a move; git checkout itself refuses if a
# move would overwrite an untracked file.
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
	echo "working tree is not clean (tracked changes); refusing to move" >&2
	exit 1
fi

git fetch --tags origin >&2

if ! git rev-parse -q --verify "refs/tags/${tag}^{commit}" >/dev/null; then
	echo "tag ${tag} not found after fetch" >&2
	exit 1
fi

old_sha="$(git rev-parse HEAD)"
old_desc="$(git describe --tags --always "$old_sha")"
new_sha="$(git rev-parse "refs/tags/${tag}^{commit}")"

# git checkout can leave files behind and still exit 0, so verify every move.
# A file it failed to delete becomes untracked, which this does not see; the
# folder check below is what stops that before the move.
checkout_and_verify() {
	local status=0 head dirty
	git checkout --detach --quiet "$new_sha" || status=$?
	head="$(git rev-parse HEAD)" || { status=1; head=unknown; }
	dirty="$(git status --porcelain --untracked-files=no)" || status=1
	if [ "$status" -ne 0 ] || [ "$head" != "$new_sha" ] || [ -n "$dirty" ]; then
		echo "checkout of ${tag} failed; HEAD may have moved; stop the deploy" >&2
		echo "HEAD is ${head}, ${tag} is ${new_sha}" >&2
		if [ -n "$dirty" ]; then
			echo "tracked files that differ from HEAD:" >&2
			echo "$dirty" >&2
		fi
		exit 1
	fi
}

if [ "$old_sha" = "$new_sha" ]; then
	checkout_and_verify
	echo "already at ${tag} (${new_sha}); nothing to do"
	exit 0
fi

if ! git merge-base --is-ancestor "$old_sha" "$new_sha"; then
	echo "${tag} is not a fast-forward from ${old_sha} (${old_desc}); refusing" >&2
	exit 1
fi

# git replaces a file by removing it and creating a new one, so what has to be
# writable is its folder (or, for a new folder, the nearest one that exists).
blocked=()
while IFS= read -r -d '' path; do
	dir="$(dirname -- "$path")"
	# A link to a folder is replaced as a file, in the folder that holds it.
	while [ ! -d "$dir" ] || [ -L "$dir" ]; do
		dir="$(dirname -- "$dir")"
	done
	if [ ! -w "$dir" ] || [ ! -x "$dir" ]; then
		blocked+=("$path")
	fi
done < <(git diff --name-only --no-renames -z "$old_sha" "$new_sha")
# A failed git diff would leave the list empty and look like nothing to check.
if ! wait "$!"; then
	echo "cannot list the files ${tag} changes; nothing was changed" >&2
	exit 1
fi
if [ "${#blocked[@]}" -gt 0 ]; then
	echo "cannot update these paths (no write access to their folder); nothing was changed:" >&2
	printf '  %s\n' "${blocked[@]}" >&2
	exit 1
fi

checkout_and_verify
echo "old: ${old_sha} (${old_desc})"
echo "new: ${new_sha} (${tag})"
