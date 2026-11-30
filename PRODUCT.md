# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

delegated: Node 22 (already on the server via nvm) with no server framework and zero runtime dependencies on the server side; client in vanilla JS with CodeMirror 6 bundled once by esbuild. Runs as a systemd service bound to 127.0.0.1, published by Caddy at files.lkev.in behind the existing oauth2-proxy Google login. Chosen for auditability: a tool with write access to the whole server should have as little third-party code as possible.

## Users

One person: the owner and only admin of a self-hosted Oracle Cloud ARM server (Ubuntu 24.04) that runs a dozen of their own projects (personal site, school notification service, music stack, university apps). Italian speaker, developer. Uses it from the phone when away from a laptop (fix a config, check why a service broke, grab or drop a file) and from desktop when it is faster than SSH + editor.

## Product Purpose

A private, installable web app (PWA) to see and change the server's file system from anywhere: browse every directory, read and edit text files, read large logs from the end, preview media and PDFs, upload and download files and folders, and rename, move, copy, delete (with a trash) and create files and folders. Success: a fix that used to need a laptop and SSH takes under a minute from the phone, and nothing is ever lost by accident.

## Positioning

Not a cloud drive and not a hosting control panel: it is the owner's own server, shown as it really is (real absolute paths, owners, permissions, sizes, modification times), with the safety rails a phone needs (reversible delete, save conflict detection, explicit read-only states) and none of the abstractions of a sync product.

## Operating Context

- Access goes through Cloudflare (proxied DNS) → Caddy → oauth2-proxy (Google login, single-address allowlist shared with the other private apps) → the app. The same login already gates deemix.lkev.in and musica.lkev.in.
- Typical jobs, all confirmed: editing code and config files; reading logs (often hundreds of MB, so tail view matters); uploading and downloading files and whole folders, sometimes large (music, backups); everyday file management with image, video and PDF previews.
- Cloudflare caps a single request body at 100 MB and times out slow responses, so large uploads must be chunked.
- Used both on a phone (often one-handed, sometimes on mobile data) and on a desktop browser.

## Capabilities and Constraints

- Runs as the `ubuntu` user: sees everything `ubuntu` can read; edits what `ubuntu` owns. Root-owned files (/etc, Caddyfile, systemd units) are visible but read-only, and the interface must say so plainly rather than fail on save.
- Authentication is delegated to oauth2-proxy (Google). The app additionally checks the forwarded identity against the same allowlist file and refuses anything not coming through that gate.
- Italian UI copy.
- Installable PWA (manifest, icons, service worker for the app shell only; file contents and listings are never cached).
- Undecided: per-folder bookmarks/favourites, full-text search inside files, permission (chmod) editing.

## Brand Commitments

None for this app. Lives under the owner's personal domain lkev.in.

## Evidence on Hand

No demo content needed: the real server file system is the content. Nothing to fabricate.

## Product Principles

1. The server as it is: real paths, real permissions, real sizes. Never hide where a file lives or who owns it.
2. Reversible by default: delete goes to a trash, saves detect conflicts, overwrites ask first.
3. Phone-first fast paths: open → edit → save, and open log → see the latest lines, each in a few taps.
4. Say why, not just no: read-only, too large, binary, permission denied are explained in place with the next possible action.
5. Nothing sensitive leaves the server unless asked: no caching of contents in the browser or at Cloudflare.
