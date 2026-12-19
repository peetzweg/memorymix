#!/bin/sh
# Deploys the pages.dev addresses (pages/README.md): `pnpm run deploy:pages`.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/.." && pwd)
wrangler="$root/node_modules/.bin/wrangler"

# deploy <project> <branch> <folder>...: the folders' files together, as that branch of that project. From a copy
# outside the repo: the app's build leaves .wrangler/deploy/config.json at the root, which wrangler finds before the
# project's wrangler.jsonc and refuses, and Pages takes no --config.
deploy() {
  project=$1
  branch=$2
  shift 2
  tmp=$(mktemp -d)
  cp "$here/$project/wrangler.jsonc" "$tmp/"
  mkdir "$tmp/public"
  for folder in "$@"; do cp -R "$folder/." "$tmp/public/"; done
  (cd "$tmp" && "$wrangler" pages deploy --branch "$branch")
  rm -rf "$tmp"
}

# The app first, so the landing page's buttons and redirects never point at nothing.
deploy memorymix app "$here/memorymix/app"
(cd "$root" && APP_URL=https://app.memorymix.pages.dev SITE_URL=https://memorymix.pages.dev pnpm site:build)
deploy memorymix main "$root/site/dist" "$here/memorymix/landing"
deploy momentmix main "$here/momentmix/public"
