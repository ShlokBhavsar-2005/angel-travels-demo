#!/usr/bin/env bash
# Publishes the last committed version of the website to Cloudflare.
# Only index.html and assets/ are copied, so nothing private is uploaded.
set -e
cd "$(dirname "$0")"
rm -rf dist && mkdir dist
git archive HEAD index.html assets | tar -x -C dist
npx --yes wrangler@4 deploy "$@"
