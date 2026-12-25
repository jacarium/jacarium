# Self-hosting

Running Jacarium in a browser from a container on your own server, such as a
Raspberry Pi (the home server): with the `jacarium-server` command, by hand,
or deployed from another machine.

Already running a version before 4.8.0? What to do, and what changes:
[Updating from a version before 4.8.0](#updating-from-a-version-before-480).

## Quick start: `jacarium-server`

From 4.8.0 a server is set up and looked after with one command, run on the
server itself (Linux; rootless podman - preferred - or Docker). Three steps:

**1. Get the command and check it.** It is one file of every release, listed
in the release's signed `SHA256SUMS.txt`. Nothing is piped into a shell:

```bash
V=4.8.0
curl -fsSLO https://github.com/jacarium/jacarium/releases/download/v$V/jacarium-server
curl -fsSLO https://github.com/jacarium/jacarium/releases/download/v$V/SHA256SUMS.txt
sha256sum --check --ignore-missing SHA256SUMS.txt      # must say:  jacarium-server: OK
mkdir -p ~/.local/bin && install -m 755 jacarium-server ~/.local/bin/
```

(`gh attestation verify jacarium-server --repo jacarium/jacarium` checks the
same file against the build that made it. If `~/.local/bin` is not on your
`PATH`, call it as `~/.local/bin/jacarium-server`.)

**2. Install.**

```bash
jacarium-server install
```

It asks for the address the server is reached at, an optional DNS name, the
port, and whether to turn on [Files and running code](#files-and-running-code)
(off unless you say so). Then it pulls the release's image, checks its
signature when `cosign` is installed (and says so when it is not), starts it
so that it survives a reboot, and prints the address and the one-time setup
code. Without questions: `jacarium-server install --yes --address 192.168.1.20
--name jacarium.lan --port 8443 --files off`. Behind a reverse proxy of your
own, on the same machine: add `--public-url https://jacarium.example.com`
(or later: `jacarium-server config --public-url ...`).

**3. Open the address**, enter the setup code, and create the administrator
account.

The same in two lines, by hand and without the command: the `podman run` and
`docker run` examples in the next section. Both ways stay supported, and one
can become the other (see "Already running Jacarium? Adopt it").

### What the command does afterwards

| | |
|---|---|
| `jacarium-server status` | what runs, where, the release and whether its signature was verified |
| `jacarium-server logs [runner]` | follow the log |
| `jacarium-server update [--version X]` | pull, verify, back up, swap, health-check; back to the previous version by itself when the new one does not start |
| `jacarium-server config` | the address, the port and the public URL of this installation |
| `jacarium-server config --public-url <url>` \| `--no-public-url` | Jacarium sits behind a reverse proxy of yours at that address (`https://jacarium.example.com`): it is told so (`JACARIUM_PUBLIC_URL`), which is what lets the Run panel, terminals and SSH sessions connect through the proxy, and it listens on `127.0.0.1:<port>` only - the proxy, on the same machine, is the way in. `install`, `update` and `adopt` take the same two options. See [When the live connection is blocked](#when-the-live-connection-is-blocked) |
| `jacarium-server rollback` | back to the version before the last update (the data is not rolled back: `restore` does that) |
| `jacarium-server backup [--to dir]` | the data and the users' files in one file (default `~/jacarium-backups`); the app is stopped for the moment it takes |
| `jacarium-server restore <file>` | put a backup back; what is there is set aside as another backup first |
| `jacarium-server files on\|off` | [Files and running code](#files-and-running-code); `--network off` runs the runner without a network |
| `jacarium-server files import --user <name> <dir> [--to folder] [--force]` | copy a directory into one user's Files: unpacked in the runner as that user, no symbolic links, a size limit (`--max-size <MB>`, default 2048), nothing overwritten without `--force` |
| `jacarium-server files export --user <name> <dir> [--from folder] [--force] [--include-secrets]` | the reverse: copy one user's Files (or one folder of them) into a directory of this machine, as ordinary files of the account that runs the command (no `podman unshare`, no sudo). The app and the runner keep running. The folders and the modification times are kept, `.git` comes along; left out, and named in the output: `.ssh`, `.git-credentials`, `.home`, `.netrc` and `.gnupg` (unless `--include-secrets`), every link that points outside the user's Files, at a folder or at nothing (a link to a file inside is exported as a copy of that file), and whatever is neither a file nor a folder. Nothing in `<dir>` is overwritten without `--force`; a missing `<dir>` is made. Only the Files: documents are exported from the app itself |
| `jacarium-server files storage` | where the users' files live, on which file system, its size and free space - and a warning when that is the disk of the system and the app's data |
| `jacarium-server files storage --path <dir> [--migrate]` | keep the users' files on a disk or partition of their own that is mounted at `<dir>` (ext4, xfs, btrfs), so Files can never fill the system disk: [A disk of their own for Files](#a-disk-of-their-own-for-files) |
| `jacarium-server files storage --size <n>G [--image file] [--migrate]` | the same without a spare disk: a fixed-size ext4 image, mounted at every boot (needs sudo); a bigger `--size` later grows it, a smaller one is refused. `--migrate` copies the present files there with their owners, verifies the copy and keeps the old volume; without it, files that exist are never moved |
| `jacarium-server users list` | accounts, roles, state |
| `jacarium-server users reset-password <name> [--make-admin] [--revoke-devices]` | a one-time temporary password |
| `jacarium-server users disable\|enable <name>`, `users delete <name> [--yes]` | as Settings > Users: the same rules (never the last administrator), the same audit trail; a deleted user's Files folder is kept as `.deleted-<id>-<time>` |
| `jacarium-server doctor` | checks the engine, lingering, the port, the certificate, the runner, where the users' files live (missing, nearly full, on the system disk), uid collisions, SELinux, rootful Docker - and says how to fix what is wrong |
| `jacarium-server adopt` | take over a Jacarium that already runs here (below) |
| `jacarium-server uninstall [--purge]` | remove it; the data and the users' files stay unless `--purge` (a Files storage of its own - `files storage` - is never removed, with or without it) |

Every command takes `--instance <name>` for a second, separate installation
on the same machine (its own port, data and files). `users disable`,
`delete` and `reset-password` also stop what that account runs on the server
(Files and running code); when the runner cannot be reached the command still
does its work and says `NOT DONE` with what was left. With the app container
stopped, the `users` commands work on its data directly.

The image is used by its digest: `update` pulls `quay.io/zerodayz/jacarium:<version>`,
asks cosign whether that digest was built by the release workflow of that
version, refuses an image that was not, and keeps the digest
(`~/.config/jacarium/deploy/<name>.release`). Without cosign the image is
used and the command says the signature was not checked.

### Already running Jacarium? Adopt it

`jacarium-server` is not required: a server set up before 4.7 keeps working,
and updating it the way you did keeps working. To have the command look
after it, adopt it - `jacarium-server doctor` shows what is on the machine
and what can be done with it, and `jacarium-server install` refuses to put a
second copy beside an existing one (never two on one data directory or one
port).

```bash
jacarium-server doctor      # what is here
jacarium-server adopt       # take the existing container over (--container <name> when there are several)
jacarium-server adopt --finish   # later: remove the old container that was kept
```

What `adopt` does with a container that was started by hand (the `podman run`
/ `docker run` of the next section, whatever its name, port or data path - it
is found by the image):

1. reads what it was started with: image, published ports and address,
   environment (`TLS_SAN` and the rest), the `/data` mount with its options,
   restart policy, network;
2. makes a backup (`~/jacarium-backups`);
3. stops it, keeps it under `<name>-pre-adopt`, and starts a new container
   with the same arguments on the **same data** - so the address, the
   accounts and the certificate the browsers already trust are the same;
4. waits for it to be healthy. If it is not, the new container is removed and
   yours is put back and started: nothing was deleted;
5. keeps the old container, stopped, until you run `jacarium-server adopt
   --finish`. There is no timer: it stays until you remove it.

From then on `update`, `backup`, `files on` and the rest work as on a fresh
installation.

| how it was set up | what happens |
|---|---|
| `podman run` / `docker run` by hand (Get started), any name, port or data path | `adopt` takes it over |
| `deploy/deploy-to-host.sh`, podman or Docker, named instances too | managed already - the command and the script share one configuration; nothing to adopt (`jacarium-server status --instance <name>`) |
| a 3.1 server with the separate central container | the next `update` (or deploy) moves it into the one container, as before |
| `docker compose` / `podman-compose` | not taken over: the compose file stays its definition. `jacarium-server adopt --container <name> --external` registers it as *managed externally* |
| your own systemd unit or Quadlet file | the same: *managed externally* |
| a pod file (`podman kube play`) | the same, and never taken over: `jacarium-server adopt --container <name> --external --kube <the pod file>`; `update` then puts the new image into that file and plays it again ([deploy/README.md](../deploy/README.md#updating-a-podman-kube-play-deployment)) |

*Managed externally* means: `status`, `backup`, `restore`, `users` and
`doctor` work; `update` pulls and verifies the new image and prints the line
to put into your compose file or unit; the container is never recreated by
the command, and `files on` points you at the unit and compose file in
"Files and running code".

### Trying a version before its release

Before a release exists there is no image to pull. `install` and `update`
then take an image you built: `--image-archive <file>` (from `podman save` or
`docker save`, gzipped or not) or `--image <local image>`. It is used as it
is - not pulled, no signature - and the command says `UNSIGNED LOCAL IMAGE`,
in `status` too. `deploy/deploy-to-host.sh <user>@<host> --archive-only`
builds the image for the host's architecture, puts it there as
`~/jacarium-<tag>-<arch>.tar.gz` with the command, and prints the install
line; plain `deploy-to-host.sh` (below) still builds, sends and installs in
one go, and what it installs is managed by `jacarium-server` on the host too.

## Updating from a version before 4.8.0

For a server that runs 4.6.x or older (4.7.0 was not released: update
straight to 4.8.0; the same steps apply to any earlier version). Which version runs:
Settings > About, or `curl -sk https://localhost:8443/api/version` on the
server.

Nothing has to be changed for 4.8.0. The data on `/data` is used as it is
(no migration runs; the accounts and their sessions stay, so people stay
signed in), the certificate is kept, and the port, the volume, the
container's user and every environment variable mean what they meant - the
command or unit that started the old version starts the new one. Everything
new is off until you turn it on, and `jacarium-server`, new in this release,
is optional.

| I installed with ... | do this |
|---|---|
| `podman run` or `docker run` by hand (the website's quick start; "Quick start with the published image" below) | [by hand, as before](#by-hand-as-before) - or [hand it to `jacarium-server`](#or-hand-it-to-jacarium-server) once, and `jacarium-server update` from then on |
| `deploy/deploy-to-host.sh` from a checkout | update the checkout and [run the script again](#installed-from-a-checkout-a-unit-or-a-compose-file) |
| `deploy/deploy-podman.sh` on the machine itself | the same: update the checkout, run it again |
| a Quadlet unit, a pod file (`podman kube play`) or a compose file of your own | put the new image into that file and restart it ([below](#installed-from-a-checkout-a-unit-or-a-compose-file)); for a pod file (`podman kube play`), step by step or with `jacarium-server`: [deploy/README.md](../deploy/README.md#updating-a-podman-kube-play-deployment) |
| any of these, behind a reverse proxy of your own (Caddy, nginx) | update as its row says, then check [the live connection](#behind-a-reverse-proxy-of-your-own) |
| the two containers of 3.0.x or 3.1 (`jacarium` and `jacarium-central`) | `deploy/deploy-to-host.sh` moves them into one: "Upgrading a 3.0.x or 3.1 target" under [Deploying to another machine](#deploying-to-another-machine-eg-raspberry-pi) |
| the desktop app | it updates as always. A desktop linked to a home server works with that server before and after the server's update, in either order |

### First, every time: a backup

Everything the server keeps is on `/data`. Copy it while the container is
stopped, before any of the ways below. With the quick start's rootless
podman the files belong to the container's user, so the copy is made in
podman's user namespace (`podman unshare`; no sudo):

```bash
podman stop jacarium
podman unshare tar -C ~/.config/jacarium/server -czpf ~/jacarium-before-4.8.tar.gz data
podman start jacarium
```

With Docker and the named volume:

```bash
docker stop jacarium
docker run --rm -v jacarium-data:/data:ro -v "$PWD":/backup alpine tar -C / -czpf /backup/jacarium-before-4.8.tar.gz data
docker start jacarium
```

The file holds every account's data, the settings with their API keys and
the server's keys, unencrypted: keep it private, and keep a copy on another
machine. (`jacarium-server adopt` and `update` make a backup of their own
first, in `~/jacarium-backups`; this one is yours either way.)

### By hand, as before

Pull the release, remove the container, start it again with the flags it
was started with - the address, `TLS_SAN`, the port and the data path of
your own command, not of this example. Podman remembers them: `podman
inspect jacarium --format '{{.Config.CreateCommand}}'`.

```bash
podman pull quay.io/zerodayz/jacarium:4.8.0
podman stop jacarium && podman rm jacarium
podman run -d --name jacarium --hostname jacarium --restart unless-stopped \
  -p 192.168.1.20:8443:8443 -e TLS_SAN="IP:192.168.1.20" \
  -v ~/.config/jacarium/server/data:/data:Z,U \
  quay.io/zerodayz/jacarium:4.8.0
```

On this machine only it is `-p 127.0.0.1:8443:8443` and no `TLS_SAN`; with
Docker it is `docker` for `podman` and `-v jacarium-data:/data` for the `-v`
line. `:latest` in place of `:4.8.0` works as it always did; a version tag
says which release runs, and is what "Going back" below needs. Keep
`--hostname`: it names the server in each browser's sync identity. Then
reload the page: nobody has to sign in again, and no setup code is asked
for.

### Or hand it to `jacarium-server`

Once, on the server. Get the command and check it against the release's
checksums (nothing is piped into a shell):

```bash
V=4.8.0
curl -fsSLO https://github.com/jacarium/jacarium/releases/download/v$V/jacarium-server
curl -fsSLO https://github.com/jacarium/jacarium/releases/download/v$V/SHA256SUMS.txt
sha256sum --check --ignore-missing SHA256SUMS.txt      # must say:  jacarium-server: OK
mkdir -p ~/.local/bin && install -m 755 jacarium-server ~/.local/bin/
```

Then let it look at the machine, take the container over, and update it:

```bash
jacarium-server doctor           # what is here and what can be done with it; changes nothing
jacarium-server adopt            # takes the container over as it is: same version, data, address, certificate
jacarium-server update           # to 4.8.0: pull, verify, back up, swap, health-check
jacarium-server adopt --finish   # when you are content: removes the old container that adopt kept
```

`adopt` reads what your container was started with, makes a backup, and
starts it again with the same arguments on the same data; when that does not
come up healthy, your container is put back and nothing was deleted
([Already running Jacarium? Adopt it](#already-running-jacarium-adopt-it)
has the details, and what it does not take over). When the container has
another name than `jacarium`, or there are several: `jacarium-server adopt
--container <name>`, and the command says which `--instance <name>` its
other commands then take. `update` goes back to the version before by itself
when the new one does not start.

From then on an update is `jacarium-server update`. It installs the release
the command itself belongs to, so for a later release either get that
release's `jacarium-server` the same way (the lines above with the new `V`)
or name the version: `jacarium-server update --version X.Y.Z`.

### Installed from a checkout, a unit or a compose file

**`deploy/deploy-to-host.sh`.** Make the backup on the target, update the
checkout to the release, and run the command you deployed with:

```bash
deploy/deploy-to-host.sh pi@192.168.0.50 stop
ssh pi@192.168.0.50 'podman unshare tar -C ~/.config/jacarium/server -czpf ~/jacarium-before-4.8.tar.gz data'
git pull                                    # or: git fetch --tags && git checkout v4.8.0
deploy/deploy-to-host.sh pi@192.168.0.50    # the same target; --instance <name> when you used one
```

The address, the name, the port and the other choices are remembered on the
target, so no option has to be repeated, and the deploy starts the container
again. (A named instance keeps its data in
`~/.config/jacarium/instances/<name>/console-data`; on a Docker target the
copy needs `sudo tar` in place of `podman unshare tar`.) This run also puts
`jacarium-server` on the target (`~/.local/bin/jacarium-server`), and what
the script deployed is managed by it already: `jacarium-server status`,
`backup`, `users` and `doctor` work there, and there is nothing to adopt.

**`deploy/deploy-podman.sh`.** The same on the machine itself: the backup
(`deploy/deploy-podman.sh stop`, the `tar` line, the data is `DATA_DIR`),
update the checkout, and run `deploy/deploy-podman.sh` again with the
settings you pass it. It rebuilds the image and starts it on the same data.

**A Quadlet unit, a pod file or a compose file.** The file stays the
definition: put the new image into it - `quay.io/zerodayz/jacarium:4.8.0`,
or its digest ("Pinning a release" below) - and restart it the way you
always do (`systemctl --user daemon-reload && systemctl --user restart
jacarium.service`, `podman kube play --replace jacarium.yaml`, `docker
compose up -d`). `jacarium-server adopt --container <name> --external`
registers such a container without ever recreating it: `status`, `backup`,
`restore`, `users` and `doctor` then work for it, and `update` pulls and
verifies the image and prints the line to put into your file. For a pod
file it can do the update itself (`adopt --container <name> --external
--kube <the pod file>`, then `update`): [deploy/README.md](../deploy/README.md#updating-a-podman-kube-play-deployment).

### Behind a reverse proxy of your own

The update itself is the row of the table your container was started by. A
proxy setup that worked before works after it: 4.8.0 accepts every live
connection the older versions accepted, and more.

One thing to check afterwards, because Files and the Run panel (once you
turn them on) depend on it more visibly than anything before: the live
connection. If the Run panel says **Live connection blocked**, or a terminal
shows nothing until the page is reloaded, either the server does not know
the address people open (the proxy replaced the `Host` header) or the
browser does not trust the proxy's certificate.
[When the live connection is blocked](#when-the-live-connection-is-blocked)
has both, with the fix for each. In short:

- **Tell the server its public address.** For a container you start by
  hand, add one of these to its `run` line and recreate it (the data and
  the certificate stay as they are):

  ```bash
  -e JACARIUM_PUBLIC_URL=https://jacarium.example.com      # the address exactly as the browser shows it
  -e TLS_SAN="IP:192.168.1.20,DNS:jacarium.example.com"    # or: the name among the server's own names
  ```

  For one that `jacarium-server` looks after: `jacarium-server config
  --public-url https://jacarium.example.com`; with `deploy-to-host.sh`:
  `--public-url https://jacarium.example.com`. Adding a name to `TLS_SAN`
  does not change a certificate that exists (the names go into it only when
  one is generated), and behind a proxy browsers never see that certificate
  anyway.
- **Safari and a proxy with a certificate authority of its own** (Caddy's
  `tls internal`): accepting the browser's warning is not enough for
  Safari's live connections. Trust the proxy's root certificate on each
  computer, or use a certificate the computers already trust; the linked
  section has the commands for each system. Until then the Run panel works
  over a slower connection where it can.

### New in 4.8.0, and off until you turn it on

| | |
|---|---|
| `jacarium-server files on` | [Files and running code](#files-and-running-code) in the browser: every signed-in user gets a folder on the server, the Run panel and terminals, in a second container (the runner). It is not a sandbox: turn it on only for people you would give a shell on that server. `files off` removes the runner and keeps the files. Without the command: the unit and the compose file in that section |
| `jacarium-server files storage --path <dir>` or `--size <n>G` | the users' files on [a disk of their own](#a-disk-of-their-own-for-files), so that they can never fill the disk the system and the app's data are on |
| `--public-url https://jacarium.example.com` | for a server behind a reverse proxy of your own, as above |
| Trash for Files on a server | what a user deletes in Files goes to Trash in the Files menu; it comes with `files on` |

None of it is needed for the server to run as it did. Without `files on`
there is no runner and no second container, and the Files page in a browser
says that Files is turned off on this server.

### Going back

Going back is two things, the old image and the data from before: the
backup. By hand - the present data is moved aside, not deleted:

```bash
podman stop jacarium && podman rm jacarium
podman unshare mv ~/.config/jacarium/server/data ~/.config/jacarium/server/data-4.8
podman unshare tar -C ~/.config/jacarium/server -xzpf ~/jacarium-before-4.8.tar.gz
podman run -d --name jacarium --hostname jacarium --restart unless-stopped \
  -p 192.168.1.20:8443:8443 -e TLS_SAN="IP:192.168.1.20" \
  -v ~/.config/jacarium/server/data:/data:Z,U \
  quay.io/zerodayz/jacarium:4.6.0
```

(`:4.6.0` stands for the version you ran. With Docker and the named volume,
empty the volume and unpack into it - `docker run --rm -v jacarium-data:/data
-v "$PWD":/backup alpine sh -c 'find /data -mindepth 1 -delete && tar -C /
-xzpf /backup/jacarium-before-4.8.tar.gz'` - then `docker run` with the old
tag.)

With `jacarium-server`:

```bash
jacarium-server rollback        # the container from before the last update runs again
jacarium-server restore ~/jacarium-backups/<the file the update wrote>
```

`rollback` changes the version and leaves the data; `restore` puts a
backup's data back, and sets what is there aside as another backup first.
What was written after the backup - documents synchronised since, new
accounts - is not in it.

## Quick start with the published image

(The commands by hand. `jacarium-server install`, above, does the same and
looks after updates and backups; a container started this way can be adopted
later.)


Each release is published as a container image for amd64 and arm64 at
`quay.io/zerodayz/jacarium` - `:latest` and one tag per version, e.g.
`:3.1.8` (built on GitHub from the release tag, with build provenance you
can verify - see the end of this section). One container holds
everything (the UI, the backend, the central server for the team features
and Caddy for HTTPS), and everything it keeps lives on one volume, `/data`.

**Podman** (rootless is fine; `:Z,U` labels the directory and gives it to
the container's user):

```bash
mkdir -p ~/.config/jacarium/server/data
podman run -d --name jacarium --hostname jacarium --restart unless-stopped \
  -p 127.0.0.1:8443:8443 \
  -v ~/.config/jacarium/server/data:/data:Z,U \
  quay.io/zerodayz/jacarium:latest
```

**Docker** (a named volume gets the right owner by itself; a bind-mounted
directory must belong to uid 1001: `sudo chown -R 1001:0 <dir>`):

```bash
docker volume create jacarium-data
docker run -d --name jacarium --hostname jacarium --restart unless-stopped \
  -p 127.0.0.1:8443:8443 \
  -v jacarium-data:/data \
  quay.io/zerodayz/jacarium:latest
```

**First sign-in.** Sign-in is on by default (`JACARIUM_AUTH_MODE=accounts`):
the first start prints a one-time setup code that creates the administrator.
Read it with `podman logs jacarium` (or `docker logs jacarium`); it is also
in the volume as `setup-code` (`<data>/setup-code`, or
`docker exec jacarium cat /data/setup-code` with a named volume). Then open
<https://localhost:8443>. The certificate is self-signed (generated on the
first start into `<data>/certs/cert.pem` and `key.pem`, for `localhost` and
`127.0.0.1`), so the browser warns once; accept it, or import `cert.pem` as
trusted. To use your own certificate, put `cert.pem` and `key.pem` in
`<data>/certs` before the first start.

**Sharing it on your network.** `-p 127.0.0.1:8443:8443` publishes it on this
machine only, on purpose: other devices, and even this machine's own LAN
address, get no answer (`curl https://<LAN-IP>:8443` fails while
`https://localhost:8443` works). To reach it from other devices:

1. Find the machine's LAN address: `ip -4 addr` (Linux) or
   `ipconfig getifaddr en0` (macOS), e.g. `192.168.1.20`.
2. Recreate the container published on that address, with the address in the
   certificate. The data stays on the volume. The first start generated a
   certificate for `localhost` only and `TLS_SAN` is read only when one is
   generated, so remove the old one first:

   ```bash
   podman stop jacarium && podman rm jacarium
   rm -f ~/.config/jacarium/server/data/certs/cert.pem ~/.config/jacarium/server/data/certs/key.pem
   podman run -d --name jacarium --hostname jacarium --restart unless-stopped \
     -p 192.168.1.20:8443:8443 -e TLS_SAN="IP:192.168.1.20" \
     -v ~/.config/jacarium/server/data:/data:Z,U \
     quay.io/zerodayz/jacarium:latest
   ```

   Keep the same `--hostname`. Add a name too if your network has one for the
   machine, e.g. `TLS_SAN="IP:192.168.1.20,DNS:jacarium.lan"`. With Docker
   and a named volume, delete the old certificate with
   `docker run --rm -v jacarium-data:/data alpine rm -f /data/certs/cert.pem /data/certs/key.pem`.
3. Open the port in the machine's firewall if it runs one:
   `sudo firewall-cmd --add-port=8443/tcp --permanent && sudo firewall-cmd --reload`
   (Fedora, RHEL) or `sudo ufw allow 8443/tcp` (Ubuntu, Debian). Docker
   publishes ports with its own firewall rules, which ufw does not see; the
   address in `-p` is what limits who can reach it.
4. From another device: `curl -kI https://192.168.1.20:8443`, then open it in
   a browser (it warns once about the self-signed certificate).

Never publish it on all addresses (`-p 8443:8443` or `0.0.0.0`) on a machine
that is reachable from the internet, and don't forward the port on your
router. For access away from home, connect through your own VPN instead;
traffic is encrypted, stored data is not, so use disk encryption
(FileVault, LUKS) on the host. `--hostname jacarium` names the
server in each browser's sync identity; keep it the same across updates.

**Updating.** Pull the new image and recreate the container; the volume
keeps everything (the hashed UI files of the previous build are kept on it
for one update, so an open tab keeps working):

```bash
podman pull quay.io/zerodayz/jacarium:latest
podman stop jacarium && podman rm jacarium
podman run -d --name jacarium ...     # the same command as the first time
```

(`docker` works the same way.) To stay on one version, use its tag instead
of `:latest`. A server deployed with `deploy/deploy-to-host.sh` is updated
by running that script again (see below).

*How many cores the server uses.* Diagnostics reads large logs (the Log
Collection Histogram, the Log Viewer) in several processes at once. By
default (Auto) the server uses its cores less one, at most 8 - one process on
a machine with one or two cores. An administrator chooses another number in
Settings > Performance (from 1, one process, to the server's core count); it
is stored in `<data>/.jacarium-workers.json` and applies to the next
analysis. `JACARIUM_WORKERS=<n>` in the container's environment sets it
instead (the page then shows it and cannot change it).

*Knowing when there is something to update.* The server does not look for
new releases unless an administrator turns it on: Settings > About >
Updates > "Check for server updates automatically" (or
`JACARIUM_UPDATE_CHECK=on` in the container's environment). The server then
asks GitHub once a day for the latest release - one plain request per
server, nothing about you or the server in it; GitHub sees the server's IP
address - and its administrators see "version X is available" with these
update steps in Settings > About. Ordinary users' browsers never contact
GitHub, and neither does the server while the check is off; "Check now"
makes that one request on the click. The result lives in
`<data>/update-check.json`. The container does not update itself: replacing
a running container from inside needs the podman or docker socket, a
privilege the app should not have.

**Starting at boot: a systemd unit (Quadlet).** On a Linux box or a
Raspberry Pi with rootless podman 4.4 or later, a Quadlet `.container` file
makes the container a systemd user service: started at boot, restarted when
it dies, logs in the journal. This is the same unit `deploy/deploy-to-host.sh`
writes on the target (see below), with the image pinned to one release by
its digest and the data on a named volume:

```ini
# ~/.config/containers/systemd/jacarium.container   (Quadlet; podman 4.4+)
[Unit]
Description=Jacarium
After=network-online.target
Wants=network-online.target

[Container]
ContainerName=jacarium
HostName=jacarium
# one release, by its digest (how to find and verify it: "Pinning a release" below)
Image=quay.io/zerodayz/jacarium@sha256:<the release's digest>
PublishPort=127.0.0.1:8443:8443
Volume=jacarium-data:/data
Environment=JACARIUM_AUTH_MODE=accounts
# Environment=TLS_SAN=IP:192.168.1.20,DNS:jacarium.lan   (with PublishPort=192.168.1.20:8443:8443)
# UserNS=keep-id:uid=1001,gid=0   (only with a bind-mounted directory instead of the named volume)

[Service]
Restart=always
RestartSec=5
TimeoutStartSec=600

[Install]
WantedBy=default.target
```

No secret belongs in this file: the API keys live on the volume in
`/data/.jacarium.env`, set in Settings. A key the container must be handed
(an external central server's `JACARIUM_CENTRAL_TICKET_KEY`, say) goes
into `podman secret create <name> -` and the unit gets
`Secret=<name>,type=env,target=JACARIUM_CENTRAL_TICKET_KEY`. The image's
own health check (the console and, when it runs, the central server behind
it) is inherited - `podman ps` shows `healthy` - so the unit needs no
`HealthCmd`. The named volume is created on the first start and owned by
the container's user; a bind-mounted directory instead (`Volume=%h/.config/jacarium/server/data:/data:Z,U`)
is what the quick start does, and `deploy-to-host.sh` maps the user with
`UserNS=keep-id:uid=1001,gid=0`. Install it:

```bash
mkdir -p ~/.config/containers/systemd
cp jacarium.container ~/.config/containers/systemd/
systemctl --user daemon-reload                 # Quadlet generates jacarium.service from the file
systemctl --user start jacarium.service
systemctl --user status jacarium.service
journalctl --user -u jacarium.service -f       # the logs (the setup code of the first start is here)
loginctl enable-linger "$USER"                 # rootless: start at boot without a login session
```

*Pinning a release.* A digest names exactly one image; a tag can move.
The digest of a release is what the signature covers, so read it from the
verification itself (the commands are SECURITY.md's, under "Verify this
release"; `X.Y.Z` is the version):

```bash
gh attestation verify oci://quay.io/zerodayz/jacarium:X.Y.Z --repo jacarium/jacarium \
  --signer-workflow jacarium/jacarium/.github/workflows/build.yml --deny-self-hosted-runners
cosign verify quay.io/zerodayz/jacarium:X.Y.Z \
  --certificate-identity https://github.com/jacarium/jacarium/.github/workflows/build.yml@refs/tags/vX.Y.Z \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  | jq -r '.[0].critical.image."docker-manifest-digest"'     # sha256:... - this goes after the @ in Image=
skopeo inspect docker://quay.io/zerodayz/jacarium:X.Y.Z --format '{{ .Digest }}'   # the same digest, unsigned
```

*Updating.* With a digest in `Image=`, updating means putting the next
release's verified digest in the file and `systemctl --user daemon-reload
&& systemctl --user restart jacarium.service` - the choice of version stays
yours, which is the point of pinning. If you would rather have podman
follow new releases on its own, `Image=` must be a tag
(`quay.io/zerodayz/jacarium:latest`) and the unit gets
`AutoUpdate=registry`; then `systemctl --user enable --now
podman-auto-update.timer` pulls the image daily, restarts the unit when it
changed, and rolls back when the restarted unit fails its health check
(`podman auto-update --dry-run` shows what would change). The two
exclude each other: auto-update follows the tag without verifying it.

**A pod file for `podman kube play` (and Kubernetes).** The same
deployment as a Kubernetes-style YAML, for people who keep their services
in that form: a persistent volume claim for `/data` and one pod, pinned by
digest, running as the image's user with every capability dropped, the
image's health check as the probes:

```yaml
# jacarium.yaml
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: jacarium-data
spec:
  accessModes: [ReadWriteOnce]
  resources:
    requests:
      storage: 10Gi
---
apiVersion: v1
kind: Pod
metadata:
  name: jacarium
  labels:
    app: jacarium
spec:
  hostname: jacarium
  securityContext:
    runAsUser: 1001
    runAsGroup: 0
    fsGroup: 0
    runAsNonRoot: true
  containers:
  - name: jacarium
    image: quay.io/zerodayz/jacarium@sha256:<the release's digest>
    env:
    - name: JACARIUM_AUTH_MODE
      value: accounts
    # - name: TLS_SAN
    #   value: IP:192.168.1.20,DNS:jacarium.lan
    ports:
    - name: https
      containerPort: 8443
      hostIP: 127.0.0.1
      hostPort: 8443
    livenessProbe:
      exec:
        command: ["/bin/sh", "-c", "curl -fsk https://127.0.0.1:8443/health >/dev/null && { [ ! -f /tmp/central.expected ] || curl -fsk https://127.0.0.1:8443/central/api/health >/dev/null; }"]
      initialDelaySeconds: 30
      periodSeconds: 30
      timeoutSeconds: 8
      failureThreshold: 3
    readinessProbe:
      exec:
        command: ["/bin/sh", "-c", "curl -fsk https://127.0.0.1:8443/health >/dev/null"]
      initialDelaySeconds: 10
      periodSeconds: 10
    resources:
      requests:
        cpu: 250m
        memory: 512Mi
      limits:
        memory: 2Gi
    securityContext:
      allowPrivilegeEscalation: false
      capabilities:
        drop: [ALL]
    volumeMounts:
    - name: data
      mountPath: /data
  volumes:
  - name: data
    persistentVolumeClaim:
      claimName: jacarium-data
```

```bash
podman kube play jacarium.yaml                 # the claim becomes the named volume jacarium-data
podman logs jacarium-jacarium                  # the setup code of the first start
podman kube play --replace jacarium.yaml       # after editing the file (a new digest, TLS_SAN)
podman kube down jacarium.yaml                 # stops and removes the pod; the volume stays
podman kube down --force jacarium.yaml         # ... and removes the volume: everything is gone
```

Secrets stay out of the file as above (a `podman secret` or a Kubernetes
`Secret`, read with `valueFrom.secretKeyRef`). On plain Kubernetes
(`kubectl apply -f jacarium.yaml`) run it as a `Deployment` with one
replica and expose it with a `Service` or an Ingress instead of `hostPort`,
and mount your certificate as a `Secret` at `/data/certs` (or point
`TLS_CERT_FILE` / `TLS_KEY_FILE` at the mount); `fsGroup: 0` needs a volume
driver that applies it, otherwise make the volume writable by uid 1001. A
`.kube` Quadlet (`Yaml=%h/jacarium.yaml` under `[Kube]`) runs the pod file
as a systemd service like the `.container` above.

**With Files and running code.** `deploy/jacarium.kube.files-run.yaml` is
the pod file for the app and its runner ([Files and running
code](#files-and-running-code) says what that turns on, and for whom): the
pod above with `JACARIUM_FILES_RUN` set to `on`, a second pod for the
runner, and three claims - the data, the users' files (mounted in the
runner only) and the volume both pods mount, with the runner's socket. They
are two pods, not two containers in one, because the containers of a pod
share one loopback and the app's backend and central server listen on
theirs for Caddy alone. Put the release's digest into **both** pods - the
same one - and:

```bash
podman kube play jacarium.kube.files-run.yaml             # the first start
podman ps                                                 # jacarium-jacarium and jacarium-runner-runner: healthy
podman kube play --replace jacarium.kube.files-run.yaml   # after editing it: a new digest, in both pods
podman kube down jacarium.kube.files-run.yaml             # stops and removes both pods; the volumes stay
podman kube down jacarium.kube.files-run.yaml && podman volume export jacarium-data --output data.tar \
  && podman volume export jacarium-files --output files.tar && podman kube play jacarium.kube.files-run.yaml   # a backup
```

Files, in the Documents sidebar of the browser, lists your folder when it
works; when it does not, the app says which of the three parts is missing,
and `podman logs jacarium-runner-runner` says
why the runner refused to start. Replacing the runner's pod ends the users'
running programs and terminals. (`podman kube down --force` removes the
volumes too, the users' files with them; it says "no such volume" for the
one both pods name, which it removed once already.)

*Whose root the runner's root is.* Played by an ordinary account, the
runner's root is that account. Played by root - rootful podman - it is
**the host's root**, held by four capabilities, `no-new-privileges`,
podman's seccomp profile and a read-only container, and users' programs run
under the host's uids 20000 and up: the last row of the table in "Files and
running code with Docker" applies as it stands. When the host uses uids
between 20000 and 59999, set `JACARIUM_RUNNER_UID_BASE` in the runner to a
free block before the first start, never afterwards. Moving a deployment
that root plays to an ordinary account:
[deploy/MIGRATE-ROOTLESS.md](../deploy/MIGRATE-ROOTLESS.md).

*A pod that already runs.* Keep its pod as it is - its name, its data
(a claim or a `hostPath`), its annotations - and add four things to its
file: `JACARIUM_FILES_RUN` with the value `"on"` in the app's `env`, the
volume `jacarium-runner-socket` mounted at `/run/jacarium-runner` in the
app, that claim, and the runner's pod, copied from the file with the app's
own image. Then `podman kube play --replace` on that file: the data is
used as it is. With a folder of the host for the files, the runner's pod
gets the annotation `bind-mount-options: <the folder>:Z`; the folder
belongs to the account that plays the file and is not inside the app's data.

What a pod file cannot say (podman 5.3): a limit on the runner's processes
- the unit's `--pids-limit 512`; it gets the engine's default - and
`Network=none` for the runner alone. `runAsNonRoot` stays on the app; the
runner must be its container's root and does not carry it (podman does not
check that field; Kubernetes does). Updating, with `jacarium-server` or by
hand, is in [deploy/README.md](../deploy/README.md#updating-a-podman-kube-play-deployment).

**Backups.** The `/data` volume is the backup: the accounts database
(`accounts.sqlite`), every account's files under `users/`, the settings
(`.jacarium.env`, API keys included - keep it private), the certificate
(`certs/`), the reports Diagnostics browses (`reports/`) and the central
server's state (`central/data` and `central/keys` - without
`keys/yjs-encryption.key` the shared documents are unreadable). Stop the
container, copy the directory (or the named volume's contents), start it
again. Restoring is the reverse.

**Verifying the image.** Each image is built on GitHub from the release tag
and its build provenance is recorded there:

```bash
gh attestation verify oci://quay.io/zerodayz/jacarium:3.1.8 --repo jacarium/jacarium
```

The rest of this page is about building the image yourself and deploying it
to another machine.

## Running in a browser (container)

The desktop app is the primary way to use Jacarium. The same code
also runs as a server: **one container** with the built UI, the Flask
backend, the central server (the team features, `jacarium-central/`, Node)
behind `/central`, and Caddy in front (HTTPS), opened in any modern
browser. Build and run it with Podman (Docker works the same way with
`deploy/Containerfile`):

```bash
# build the image and start it on https://127.0.0.1:8443 (this machine only)
deploy/deploy-podman.sh

# share it on your LAN instead (see the warning below)
BIND_ADDRESS=192.168.1.20 TLS_SAN="IP:192.168.1.20,DNS:console.lan" deploy/deploy-podman.sh

deploy/deploy-podman.sh status | logs | stop | restart | clean
```

By hand, the same thing is:

```bash
podman build -f deploy/Containerfile -t jacarium:latest .
mkdir -p ~/.config/jacarium/server/data
podman run -d --name jacarium --restart unless-stopped \
  -p 127.0.0.1:8443:8443 \
  -v ~/.config/jacarium/server/data:/data:Z,U \
  jacarium:latest
```

The image is built from pinned base images (UBI 9 minimal with Red Hat's Python 3.14, Node 26,
Caddy 2.11, all by digest), installs the Python dependencies from
`backend/requirements.txt` at the versions pinned in
`backend/requirements.lock` (the same versions the desktop venv and the
PyInstaller build use, see [Python dependencies](DEVELOPMENT.md#python-dependencies)),
the central server's production dependencies from its own lock file
(`jacarium-central/package-lock.json`, installed in the Node build stage;
the Node binary itself comes from that stage), OpenSSH (for the workflow
SSH node) and Taskwarrior 2.6.2 (built from the checksummed source tarball:
EPEL 9 does not carry it), and runs as an unprivileged user. About 1.2 GB
on arm64 (the central server adds some 150 MB: Node and its modules).

**Three processes, one container.** `deploy/entrypoint.sh` (PID 1) starts
gunicorn (the backend, loopback), the central server (`node
/app/central/server.js`, loopback port 3000, its state under
`/data/central`) and Caddy, forwards TERM/INT to all three and waits. The
central server is supervised: a crash is restarted in place after 1 s
(doubling up to 30 s while it keeps failing, reset after a minute of
running) while the console stays up; Caddy or gunicorn exiting ends the
container, which the runtime's restart policy brings back. The
`HEALTHCHECK` asks `/health` **and** `/central/api/health`: the container
is unhealthy when either is down. The central server's lines carry a
`[central]` prefix in the container log. At idle the container uses about
110 MB (node 75 MB, gunicorn 100 MB over two processes, Caddy 45 MB; the
cgroup counts shared pages once). `JACARIUM_CENTRAL=off` runs the container
without the central server (no `/central` route, no team features);
`CENTRAL_UPSTREAM=host:port` forwards `/central` to a central server
running elsewhere instead (the 3.1 two-container shape, with
`JACARIUM_CENTRAL_TICKET_KEY` given in the environment).

**Keys.** On first start the entrypoint generates
`<DATA_DIR>/central/keys/yjs-encryption.key` (shared documents are
encrypted at rest with it - back it up; without it they are unreadable) and
`<DATA_DIR>/central/keys/account-ticket.key` (the key the backend signs
account tickets with and the central server verifies them with), both
0600; neither ever appears in a process argument. The client registry and
the encrypted Yjs snapshots live in `<DATA_DIR>/central/data`. One volume
backs everything.

Every stage of the Containerfile carries the label
`com.jacarium.image=deploy` (`com.jacarium.stage=ui|taskwarrior|app`),
and after each successful build `deploy/prune-images.sh` removes what the
build superseded - the previous image once the tag moved on, older stage
results - by that label only: nothing else on the machine, and never an
image a container (running or stopped) still uses. The newest untagged
result of the `ui` and `taskwarrior` stages is kept on purpose: it is that
stage's build cache (about 1.2 GB each), and with it an unchanged rebuild
takes seconds instead of recompiling Taskwarrior and rebuilding the UI.
`deploy/deploy-podman.sh clean` removes every image of the deployment
including those (the next build starts from the base images, a few
minutes) and keeps the `/data` volume. On macOS the Podman VM
needs about 4 GB of memory for the UI build (`podman machine set --memory
6144`).

### Sign-in and accounts

The server asks for a sign-in (`JACARIUM_AUTH_MODE=accounts`, the
default of `deploy/deploy-podman.sh` and `deploy/deploy-to-host.sh`).
**First run:** no account exists, so the backend prints a one-time *setup
code* in its log and writes it to `setup-code` on the data volume
(`deploy/deploy-podman.sh logs`, or `cat
~/.config/jacarium/server/data/setup-code` on the host). The
sign-in page asks for it once and creates the administrator; the file is
removed. Administrators add accounts in Settings > Users; everyone can
change their password and display name in Settings > General.

Every account has its own data: the browser keeps one database per account
(`Jacarium-<id>`), and on the server everything personal lives under
`/data/users/<id>/` - the settings file with the API keys, the Taskwarrior
data (`~/.task`, `~/.taskrc`: `~` is the account's home there), SSH
`known_hosts` and identities (`~/.ssh/id_*` - only an account's own keys
are ever offered), the RAG index, the Google Calendar token and a
`reports/` directory of its own. Administrators also keep *server
defaults* (Settings > Integrations / AI Providers, "server defaults")
that every account inherits until it sets its own - the place for a shared
API key. The shared `/data/reports` tree is readable by everyone
(Diagnostics: type its path as the directory); copy files there on the
host.

Sessions are an HttpOnly `__Host-` cookie (Secure, SameSite=Strict, 30 days
idle / 90 days absolute); every state-changing request must carry
`X-Requested-With: Jacarium` (the app does; `curl` users add it), and
Caddy still refuses cross-site requests. Sign-in attempts are rate limited.

**Administration (Settings > Users, administrators only):** create
accounts, reset a password, disable/enable, promote/demote (the role
button), delete an account (the username must be typed; its data
directory stays on the volume), and per account see its sessions and
linked desktop profiles and end/revoke them, download its server-side
backups and delete its data on the server. The last administrator can
neither be disabled, demoted nor deleted - the lockout of a forgotten
password is never recreated by a click. Everyone sees their own sessions
("Where you are signed in", sign out one or "everywhere else") and linked
devices in Settings > General > Account. **Settings > Audit** shows the
server's account log: sign-ins and failed attempts, password changes,
resets and recoveries, accounts created/disabled/promoted/deleted,
sessions and devices ended, settings saved, and every data deletion
(`/data/accounts-audit.log`; never a secret). Repeats of the same event
(the same account, device and address) are one row with a count
and its first and last time, by day or over the whole time range, and
open to the single times; failed and refused attempts, deletions, and an
account used from an address or a device it never used before are
marked. A device is a linked desktop profile: its lines (linking, server
tickets, revoking) carry `device_id`, a short digest of the device
token's record - never the token - and `device_name`, so a second desktop
behind a known address is a new device, and a ticket by a device after
it was revoked would be marked "Revoked device". A browser session has no
such reference (`device=session`), and lines written before the
reference existed have none either: they are never called a new device.
A summary counts the last 24 hours and 7 days; the events can be
filtered (kind, account, time range, search), paged, and exported as CSV
or JSON. The server groups the whole log, so the counts hold beyond the
page shown; a desktop linked to a server older than this view groups the
last 2,000 lines it is sent and says so.

**Delete all my data on the server** (Settings > General, with sign-in):
the opposite of Wipe Database, which resets only one device. It removes
the account's synchronised records from the server for every device:
each browser and linked desktop profile empties those records at its next
synchronisation instead of uploading them again - a device that was
offline too (its push with the old generation is refused and it
resynchronises from the empty store, after a local snapshot). A backup in
Export Database format is written under the account first
(`/data/users/<id>/backups/`, the last 3 kept; listed and downloadable in
the same section and, for administrators, under the user in Settings >
Users) and restores with Settings > General > Import Database. Required:
the account's password typed again and the username typed out; a linked
device's token cannot do it; three attempts per hour; every deletion is
in the audit log. The per-account files on the server (Taskwarrior data,
SSH keys and known_hosts, the settings file with the API keys, the
calendar token, the RAG index, the reports directory) are not touched
unless "Also delete my files on the server" is ticked - then they are
archived next to the backup (`<time>-files.tar.gz`) and removed; the
account and its backups stay. An administrator
can do the same for any account with their own password and the target's
username.

**Versions and the desktop app.** The server reports its version at
`/api/version` (`{app, protocol}`: the app version from `package.json`,
the compatibility protocol from `protocol.json` - the one source of truth
for both sides; no sign-in needed). A linked desktop app compares them
with its own when it links and before every synchronisation: the same
version says nothing; a different version with the same protocol shows a
small dismissible notice ("Desktop x.y.z, home server a.b.c") with a link
to the server's downloads; a different protocol *pauses* synchronisation -
nothing is merged or wiped - and a banner says which side to update; a
server from before this endpoint counts as an old server (notice). Both
versions show in Settings > General > Home server.

**Desktop app downloads from the server.** `https://<server>/api/downloads/`
lists the published installers with version, size and SHA-256 (links on the
sign-in page and in Settings > General > Database). The installers live on
the data volume (`/data/downloads/`, never in the image):

```bash
deploy/deploy-to-host.sh pi@192.168.0.50 publish-desktop --build      # builds macOS arm64 (dmg + zip) and copies what changed
deploy/deploy-to-host.sh pi@192.168.0.50 publish-desktop              # publishes the existing dist-electron/ output
deploy/deploy-to-host.sh pi@192.168.0.50 publish-desktop --build --linux   # also Linux AppImage arm64/x64 (without the packaged Python backend)
```

Only changed files travel; a normal deploy never touches them; the page
says so when nothing is published. The source code goes with them:
`jacarium-<version>-src.tar.gz`, a `git archive` of the release tag
(committed files only), listed under "Source code" with the Linux build
steps (`tar xzf ...; cd jacarium-<version>; ./rebuild.sh` - on a
Linux host with Node.js 20+, Python 3.14 and venv). The macOS build has no Apple Developer ID
(ad-hoc signed since 4.5.3): the page explains the first-open steps
(System Settings > Privacy & Security > Open Anyway, or `xattr -dr
com.apple.quarantine`; [DESKTOP.md](DESKTOP.md#opening-the-app-on-macos)). Downloads need no sign-in (an installer is public
by nature; the service is on your LAN behind your proxy); names are
checked strictly, there is no directory listing.

**Forgot the admin password?** An administrator sets a new one in
Settings > Users; the only administrator, or anyone without one, recovers
from the server itself - whoever can run commands there owns it (there is
no e-mail):

```bash
deploy/deploy-to-host.sh pi@192.168.0.50 list-users              # usernames, roles, state - no secrets
deploy/deploy-to-host.sh pi@192.168.0.50 reset-password <username>
# local container: deploy/deploy-podman.sh reset-password <username>
# inside any container: cd /app/backend && python -m accounts reset-password <username>
```

It prints a one-time temporary password (never stored in clear), ends every
session of that user, re-enables the account if it was disabled and keeps
its linked desktop profiles (`--revoke-devices` revokes them;
`--make-admin` also makes the user an administrator). Sign in with the
temporary password: the app asks for a new one before anything else (the
server refuses every other request until then), and the temporary password
stops working. Each recovery is recorded in `accounts-audit.log` on the
data volume.

**Upgrading a server that ran without sign-in:** the next deploy switches
it to accounts (`--auth-mode none` / `AUTH_MODE=none` keeps the open
deployment). When the administrator account is created, the data the
container collected so far is adopted - copied, never moved: the settings
file becomes the server defaults, the Taskwarrior data, `known_hosts`, SSH
identities and the calendar token go to the administrator's own home
(`/data/migrated-to-accounts.json` records it). Each browser is offered
its pre-sign-in data at its first sign-in (it stays until deleted from
Settings > General).

For access from outside your network use a VPN (WireGuard, NetBird or
similar); never publish the port on the internet.

### Single sign-on (OpenID Connect)

Optional, and off unless you configure it: a server without the settings
below behaves exactly as before - no button, no extra setting, nothing to
decide. With them, the sign-in page gets a "Sign in with SSO" button next to
the password form, and accounts can sign in through your identity provider
(Keycloak, Authentik, Authelia, Dex, Pocket ID, Entra ID, Google, ...: any
provider with OpenID Connect discovery that signs its ID tokens with RS256,
PS256 or ES256). Requested in [#46](https://github.com/jacarium/jacarium/issues/46).

**1. Register Jacarium at the provider** as a confidential client (web
application) with the authorization-code flow and this redirect URI:

```text
https://<your Jacarium address>/api/auth/sso/callback
```

**2. Give the container its settings**, as environment variables or - the
same on every kind of deployment - as lines in `sso.env` on the data volume
(`/data/sso.env`, read at every start; keep it `0600`, it holds the client
secret). Every value may instead come from a file named by `<NAME>_FILE`
(container secrets).

```ini
# /data/sso.env
JACARIUM_PUBLIC_URL=https://jacarium.example.com:8443
JACARIUM_OIDC_ISSUER=https://id.example.com/realms/home
JACARIUM_OIDC_CLIENT_ID=jacarium
JACARIUM_OIDC_CLIENT_SECRET=<the client secret>
```

| Setting | Default | What it does |
|---|---|---|
| `JACARIUM_PUBLIC_URL` | required | The address people open Jacarium at; the redirect URI is built from it. A console deployed with `deploy-to-host.sh --public-url` has it already, in its environment (which wins over `sso.env`); it is also the origin live connections are accepted from behind a reverse proxy |
| `JACARIUM_OIDC_ISSUER` | required | The provider's issuer URL (https; its discovery document must name the same issuer) |
| `JACARIUM_OIDC_CLIENT_ID`, `JACARIUM_OIDC_CLIENT_SECRET` | required | The client you registered |
| `JACARIUM_OIDC_SCOPES` | `openid profile email` | Add your provider's groups scope here if it has one |
| `JACARIUM_OIDC_BUTTON_LABEL` | `Sign in with SSO` | The button's text |
| `JACARIUM_OIDC_AUTO_CREATE` | off | `1`: an allowed identity without an account gets one at its first sign-in |
| `JACARIUM_OIDC_ALLOWED_GROUPS` | none | Comma list: the identity must be in one of them (the `groups` claim; `JACARIUM_OIDC_GROUPS_CLAIM` renames it) |
| `JACARIUM_OIDC_ALLOWED_EMAIL_DOMAINS` | none | Comma list: the identity's email must be **verified by the provider** and in one of these domains |
| `JACARIUM_OIDC_REQUIRED_CLAIM` | none | `name=value`: that claim must hold that value |
| `JACARIUM_OIDC_ADMIN_GROUPS` | none | Comma list: a member becomes an administrator at sign-in |
| `JACARIUM_OIDC_USERNAME_CLAIM` | `preferred_username` | Where a NEW account's username comes from |
| `JACARIUM_OIDC_DISABLE_PASSWORD_LOGIN` | off | `1`: passwords sign in administrators only |
| `JACARIUM_OIDC_END_SESSION` | off | `1`: signing out of an SSO session also goes to the provider's sign-out page |

The server's log says at every start what is in force (`single sign-on: on,
issuer ...; linked accounts only; allow-list: ...`), or why it is not active.

**Who gets in.** By default only accounts that are already linked to an
identity: a successful sign-in at the provider is not enough. An account is
matched by the provider's issuer and the identity's subject (`sub`) and by
nothing else - a username or an email in a token never selects an existing
account, so nobody becomes `admin` by being called `admin` at the provider.
There are three ways an identity gets linked:

- **You link your own account**: Settings > General > Single sign-on, with
  your password, then one sign-in at the provider. Unlinking is there too
  (password again).
- **An administrator approves an email**: Settings > Users > SSO on an
  account (or "SSO email" when creating one, which needs no password): the
  next sign-in whose provider-verified email is that address links to that
  account, once.
- **Accounts are created at the first sign-in** (`JACARIUM_OIDC_AUTO_CREATE=1`):
  as an ordinary user, named after `preferred_username`. If an account with
  that username already exists, the sign-in is refused and its owner links it
  from Settings instead. Combine this with an allow-list unless every identity
  of your provider may have an account - with a public provider such as
  Google that would be everyone; the log warns when no allow-list is set.

The allow-lists (group, verified email domain, required claim) apply to every
SSO sign-in, also of accounts that are already linked: removing someone from
the group at the provider closes that way in. Their open sessions and linked
desktop profiles are not ended by that; an administrator ends them in
Settings > Users or disables the account.

**Administrators.** No claim grants the role unless you set
`JACARIUM_OIDC_ADMIN_GROUPS`. A member is promoted at sign-in (recorded in the
audit log); leaving the group does not demote - an administrator does that in
Settings > Users, where the last administrator is protected as always.

**Passwords and single sign-on side by side.** Both work unless you set
`JACARIUM_OIDC_DISABLE_PASSWORD_LOGIN=1`. Then the sign-in page shows the SSO
button and a small "Administrator sign-in with a password" link: users'
passwords are refused, administrators keep theirs - the way back in when the
provider is down or misconfigured. Keep at least one administrator with a
password you know; `reset-password` on the host (above) works in every case.

**Accounts without a password.** An account created through single sign-on
has none. It needs one for three things: linking the desktop app, confirming
administrative actions from a linked desktop, and "Delete all my data on the
server". Settings > General offers "Confirm with single sign-on" (a fresh
sign-in at the provider) and then lets it set one.

**The desktop app** links to the server with username and password, as
before; an SSO-only account sets a password first. The desktop app on its
own, and a server with `JACARIUM_AUTH_MODE=none`, never use any of this.

**Turning it off again.** Remove the settings and restart: the button and the
settings parts disappear, linked accounts with a password sign in with it,
and for an account that has none an administrator sets one in Settings >
Users (or `reset-password` on the host). The links are kept, so turning it
back on restores them.

**Upgrading.** The first start of 4.5.0 adds three empty columns to
`accounts.sqlite` in one transaction and first writes a copy of the database
next to it (`accounts.sqlite.before-sso`), whether or not you use single
sign-on. Nothing else changes; once you are satisfied the copy can be deleted.

**Troubleshooting.** The sign-in page only ever shows one of Jacarium's own
short messages; the reason in the provider's words is in the server log
(`single sign-on refused ...`) and in Settings > Audit. `https` is required
for the issuer and its endpoints; for a provider on your own machine during
development, `JACARIUM_OIDC_ALLOW_INSECURE_LOCALHOST=1` accepts
`http://localhost`.

### Your data follows your account (synchronisation)

With sign-in, the browser's database synchronises with the server: every
device you sign in on converges on the same documents, boards, workflows,
tasks (the app's task rows), templates, categories, SSH commands, media
and the other tables (`src/utils/mergeCore.js` lists them). It works like
Import with merge, continuously:

- every record has one identity across devices (documents their
  `stableId`, kanban cards their `yjsId`, the rest a `syncId`), so a rename
  or a move never duplicates anything;
- the server orders all writes (a revision per record, a change sequence
  per account): a later edit replaces an earlier one, whatever the devices'
  clocks say; only two edits of the SAME revision - both made offline -
  are decided by the newer timestamp, and a clock that runs ahead is
  clamped on the server;
- deletions travel as tombstones, so a document deleted on one device
  disappears everywhere (an edit newer than the deletion brings it back);
- nothing is lost silently: when a newer edit from another device replaces
  yours, your version is kept as a "`<title> (conflict copy <time>)`"
  document on your device and as a version on the server
  (`/api/sync/versions`), and the Sync section of Settings > General says
  so; before a browser's existing data is first reconciled with the
  server, a snapshot in the Export Database format is kept there
  (download it from the same section; Import Database restores it);
- documents created on two devices before they were linked are paired by
  title + category (the newer content wins, like an import) instead of
  being duplicated;
- when you open a document, the latest changes are fetched first
  ("Updating from the server..."); the app also synchronises when the
  window regains focus or the browser comes back online, every 30 s while
  visible, and 1.5 s after your last change. The cloud icon in the
  bottom-right corner shows the state (click: sync now).

**Taskwarrior follows your account.** A task's identity is its Taskwarrior
uuid, and each device applies what arrives to its own Taskwarrior: a task
added, modified or completed on one device (the app's Tasks page works
CLI-first and re-reads `task export`) is imported into the Taskwarrior
instance of the same name on every other device - the Pi's for a browser,
the local one for a linked desktop profile (an instance that does not
exist there yet is initialised under `~/.task/<name>` first). A task purged
on one device is purged everywhere. The app's own data files are not
synchronised: this is the app keeping the instances aligned through the
CLI, so Taskwarrior on each side stays the source of truth it always was.

Wipe Database empties this browser only: the account's data is on the
server and returns at the next synchronisation. Not synchronised (yet):
the AI chat history, saved JQL queries and custom grids/quizzes (browser
storage).

### Without sign-in (`JACARIUM_AUTH_MODE=none`)

The earlier open deployment: **no authentication**. Anyone who can open
the published port can use the whole app and, through it, the SSH node,
Taskwarrior and the integration credentials stored in the container. The
deploy script then publishes it on `127.0.0.1` unless you set
`BIND_ADDRESS` to one address (it refuses `0.0.0.0` without
`ALLOW_ANY_ADDRESS=1`). Use it on your own machine, behind an SSH tunnel,
or on a trusted network only. Inside the container Flask listens on
loopback and Caddy is the only entry point; Caddy also refuses cross-site
requests, so a web page you visit elsewhere cannot drive the API with your
browser.

What the backend refuses even without a sign-in: there is no "run any
`task` command" route, a report filter may only contain filter terms (never
a word that `task` could read as a command, `execute` included), Taskwarrior
instances must live under `/data/.task` (`rcPath` inside it or `~/.taskrc`,
`dataPath` inside it; the taskrc lines the app writes are validated), a
Settings save cannot set a name that steers the process or its `task` /
`ssh` children (`TASKDATA`, `HTTPS_PROXY`, `SSL_CERT_FILE`, `LD_*`,
`PYTHON*`, `JACARIUM_*`, ...), and SSH connection reuse
(ControlMaster) is off, since one process serves every user of the proxy.

### Files and running code

Files (a folder of files in the Documents sidebar), the Run panel, its
terminals and the Run buttons on code blocks exist on a server too - **off
unless the administrator turns them on**, and then for **every signed-in
user** of the instance. Programs do not run in the app container. They run
in a second container, the **runner**, which holds the users' files and
nothing of the app.

**This is remote code execution by design.** Whoever has an account can run
any program in the runner, with a shell. The runner is not a sandbox and
this document does not call it one: it is a separate container with fewer
rights, and what follows says exactly what a user's program can and cannot
reach. Turn the feature on only for people you would give a shell on that
container.

*What a user can reach.* Their own folder (`/files/<account id>`, their
home directory there), the programs of the image (bash, sh, Python 3.14
with pip, Node.js), a temporary directory of their own, and the runner's
network: by default whatever the host can reach, your LAN and the services
of the host included. *What a user cannot reach.* Other users' folders
(each account's programs run under a Unix uid of their own, and each
folder is mode 0700 and owned by that uid - the kernel refuses, not only
the app), the socket and the secret the app talks to the runner with, and
anything of the app: the runner has no access to the app's data volume, its
database, its settings and API keys, its environment or its TLS keys. All
users share the runner's processor and memory limits and the Files storage;
there are no per-user quotas (see "Limits", and "A disk of their own for
Files" for what keeps Files from filling the server's disk).

**Turning it on with `deploy-to-host.sh`.** On a machine deployed with
`deploy/deploy-to-host.sh` (podman or Docker, sign-in on) one option does all
of it:

```bash
deploy/deploy-to-host.sh pi@192.168.0.50 --files-run on    # off turns it off again
```

The choice is remembered per instance (`FILES_RUN` in
`~/.config/jacarium/deploy-to-host.conf` on the target), so later deploys
and updates keep it without the option. `on` installs the runner beside the
console as its own unit, `jacarium-runner.service` (`jacarium-<instance>-runner`
for a named instance) - the unit below with the image that was just
deployed, never pulled - and gives the console the drop-in below; the
runner is updated and restarted with every new image (which ends the users'
running programs and terminals) and left alone when nothing changed.
`status` shows it. `off` removes the runner, its unit, the drop-in and the
socket's volume, and **keeps the users' files** (the volume
`jacarium-files`, `jacarium-<instance>-files`); so does `uninstall`, and
only `uninstall --purge` deletes them. The option is refused with
`--auth-mode none`. A limit the target cannot enforce (often `cpu` under
rootless podman; memory on a Raspberry Pi OS without `cgroup_enable=memory`)
is left out, with a warning that says which. `--files-run-network off`
starts the runner without a network (`on` gives it back); `status` and
`logs` show the runner too. On a Docker target read the next part first.

**git in the runner.** From 4.8.0 the image carries `git` (the `git-core`
package: clone, commit, push, pull over https and ssh - no Perl, so no
`git svn`, `git send-email` or `git add -p`). It is a command for the
terminal of the Run panel; Jacarium itself has no git integration. Everyone
uses it as their own user of the runner, and a user's home there is their
folder (`/files/<id>`, on the Files volume), so each person's settings stay
theirs and are there again in the next session and after an update:

```bash
git config --global user.name "Your Name"          # written to ~/.gitconfig, in your folder
git config --global user.email you@example.com
git clone https://example.com/team/project.git
ssh-keygen -t ed25519                              # ~/.ssh/id_ed25519, readable by you alone
git clone git@example.com:team/project.git         # asks about the host's key the first time
```

`~/.gitconfig`, `~/.ssh` (keys, `config`, `known_hosts`) and, with
`git config --global credential.helper store`, `~/.git-credentials` belong
to the user's uid alone, like the rest of the folder: another user cannot
read them. The Files panel never lists or opens `.ssh` and
`.git-credentials`, whatever **Show hidden files** says (a repository's
`.git` is listed only while that is on); the administrator of the
server can read all of it, as every file on it - a key made here is a key
kept on this server, so give it only the access the server should have.
The first connection to a host asks in the terminal whether to trust its
key, as ssh does everywhere. The image has no editor: write the message
with `git commit -m "..."` (`less` is there for `git log` and `git diff`:
`q` leaves it). With `--files-run-network off` there is nothing
to clone from or push to.

**Files and running code with Docker.** With Docker the runner is a second
container started with `docker run --restart unless-stopped`, like the
console: the same image, every capability dropped and the four below
added, `no-new-privileges`, Docker's default seccomp profile, a read-only
root with a tmpfs `/tmp` (and a read-only tmpfs over the image's `/data`),
limits on processes, memory and CPU, the volume `jacarium-files` mounted in
the runner only and the volume `jacarium-runner-socket` shared with the
console. No port, no docker socket, none of the console's data. The console
keeps running as `--user <uid>:0`; the runner's socket and its secret are
the runner's root's, readable by group 0 and by nobody else, which is how
the console - the only other process with that group - reaches them, and a
user's program (its own uid and gid) does not.

*Whose root the runner's root is* depends on the Docker daemon, and the
deploy tells you which one you have:

| Docker daemon | The runner's supervisor is | Users' programs run as | An escape from the runner container lands in |
|---|---|---|---|
| rootless Docker | your own account | your account's subordinate uids | your account |
| `userns-remap` | an unprivileged uid of the host (`dockremap`'s range) | other uids of that range | that unprivileged uid |
| **rootful, the default** | **the host's root**, with four capabilities | **the host's uids 20000 and up** | **root on the host** |

Under rootful Docker the four capabilities, `no-new-privileges`, seccomp
and the container's namespaces are what stands between a signed-in user
and root on that machine; that is a thinner wall than a user namespace,
and it is not a sandbox. The first deploy with
`--files-run on` prints this as a warning, later deploys repeat it in one
line, and `status` shows it. There is no warning with rootless Docker or
`userns-remap`. If the machine is anything you would mind losing to one of
your users, choose one of these instead:

- *podman* (rootless) - what this project's examples use;
- *rootless Docker* - Docker's own guide ("Rootless mode");
- *`userns-remap`* - in `/etc/docker/daemon.json`:

  ```json
  { "userns-remap": "default" }
  ```

  and `sudo systemctl restart docker`. **Do not turn this on blindly on a
  machine that already runs things.** With it Docker keeps images,
  containers and volumes in a different directory
  (`/var/lib/docker/<uid>.<gid>/`), so every existing container, image and
  named volume disappears from view until the option is removed again -
  Jacarium's image has to be deployed again, and a `jacarium-files` volume
  made before is not the one in use afterwards. And the console's data
  directory (`~/.config/jacarium/server/data`, a folder of yours mounted
  into the container) is then reached by a remapped uid that does not own
  it: the console cannot write its own data, certificates and accounts
  until the folder is given to that uid. Changing owners there by hand is
  easy to get wrong; this project's scripts do not do it for you. Plan it
  as a migration: back up the data directory, turn the option on, deploy
  again, and check the console before you rely on it.

*The users' uids under rootful Docker* are the host's own numbers, so the
deploy looks at the host first (`getent passwd`, `getent group`,
`/etc/subuid`, `/etc/subgid`): with nothing between 20000 and 59999 the
users get 20000 and up; otherwise a free block further up (it says which).
The choice is written to the instance's config (`RUNNER_UID_BASE`) and
never changes afterwards, because the folders belong to those uids;
`--runner-uid-base <n>` chooses it yourself at the first deploy. The
processes are inside the runner's namespaces - they cannot see or signal
the host's processes - and their files are inside Docker's volume
directory, which only root can enter.

**Turning it on by hand** takes three things; with any one missing nothing
runs anywhere, and the app says which.

1. *The runner container.* Copy `deploy/jacarium-runner.container` next
   to `jacarium.container`, with the same image digest. It mounts two
   volumes: the Files volume (`Volume=jacarium-files:/files:Z`) and the
   socket's volume.
2. *The socket's volume in the app container*, and
3. *the switch*, `JACARIUM_FILES_RUN=on` (accounts mode only; it does
   nothing with `JACARIUM_AUTH_MODE=none`). Both go into
   `jacarium.container`, or - podman 5 and later - into a drop-in beside it,
   which a later rewrite of the unit leaves alone:

```ini
# ~/.config/containers/systemd/jacarium.container.d/files-run.conf
[Container]
Environment=JACARIUM_FILES_RUN=on
Volume=jacarium-runner-socket:/run/jacarium-runner:z
```

```bash
cp jacarium-runner.container ~/.config/containers/systemd/
systemctl --user daemon-reload
systemctl --user start jacarium-runner.service
systemctl --user restart jacarium.service
podman ps        # jacarium-runner: healthy
```

`deploy/compose.files-run.yaml` is the same pair for `podman compose`.
The app container may run with `UserNS=keep-id:uid=1001,gid=0` (as
`deploy-to-host.sh` starts it) or without; the runner must not. The
runner's unit starts it with `--image-volume ignore`, so the image's
`/data` volume (the app's data) gets no anonymous volume there: the runner
has exactly two mounts.

The Files volume is mounted into the **runner only**. The app container
never sees the files: every listing, read, write and run goes through the
runner, as the signed-in account. So the same path that the Files sidebar
shows is the path a program runs at, and there is one place where access is
decided. The app container **never gets the podman or docker socket** - it
cannot create, stop or restart containers; systemd does that
(`Restart=always`), and podman reports the runner's health.

*A folder of the host instead of the named volume.* Replace the Files line
with `Volume=%h/jacarium-files:/files:Z`. The folder must exist and belong
to the account that runs podman (that account is the runner's root). Do
not add `:U` and do not use `UserNS=keep-id` on the runner. The runner
refuses to start, with the reason in `journalctl --user -u
jacarium-runner`, when `/files` is not a mounted volume, is not its own,
or cannot be written. (`jacarium-server files storage --path` does this for
an installation it manages, on a disk of the files' own: see "A disk of
their own for Files".)

*What is on the Files volume.*

| Path                         | Contents                                                |
|------------------------------|---------------------------------------------------------|
| `<account id>/`              | one account's folder (mode 0700, owned by the account's uid); `.trash/` in it holds what the user deleted, until they restore it or delete it permanently from **Trash** in the Files menu (it counts toward the volume's use; nothing empties it by itself), with one small note per item in `.trash/.info/` |
| `.runner/uids.json`          | which uid belongs to which account (20000 and up; never reused) |
| `.deleted-<account id>-<time>/` | the folder of an account an administrator deleted: kept, out of everybody's reach, until you remove it |

A user's folder is created at their first use; adding or removing accounts
needs no change to the containers. The folders are named by the account's
id, not its name (Settings > Users shows the id). Under rootless podman the
uids are in your account's subordinate range on the host, so the files
look foreign there: back the volume up with `podman unshare tar -C
"$(podman volume inspect jacarium-files -f '{{.Mountpoint}}')" -cf
files.tar .` or as root, and restore the same way so the owners survive.
Per-account answers (the folder was allowed, the code blocks allowed with
"Always", the chosen interpreters) are in the app's data,
`users/<id>/.jacarium/server-files.json`.

#### A disk of their own for Files

Out of the box the users' files are in the volume `jacarium-files`, which
lives in the engine's storage: on the system disk, next to the app's data.
Files and terminals have no size limit of their own, so one `pip install`
too many fills that disk, and a server whose disk is full stops saving
documents for everybody. The remedy that holds for everything a user can do
is the file system's own: put Files on a file system of their own, and
its size is the limit. `jacarium-server status` and `doctor` say where the
files live, how big and how full that is, and warn while it is the system
disk.

There are two ways, and one command for both:

```bash
jacarium-server files storage                                  # where the files live now
jacarium-server files storage --path /mnt/jacarium-files --migrate   # a disk or partition you mounted
jacarium-server files storage --size 20G --migrate             # no spare disk: a fixed-size image
```

- **`--path <dir>`** - recommended when there is a disk for it. `<dir>` is
  a mount point (or a directory on one) of a disk or partition with a Linux
  file system - ext4, xfs or btrfs; exFAT, FAT and NTFS are refused,
  because every account's folder belongs to a uid of its own and those keep
  no owners. A directory on the system disk, or on the file system that
  holds the app's data, is refused too: it would limit nothing.
- **`--size <n>G`** - for a machine without a spare disk. The command makes
  an image file of exactly that size (`/var/lib/jacarium/jacarium-files.img`;
  `--image <file>` puts it elsewhere), reserves all of it at once, formats
  it as ext4 and writes a systemd mount unit that mounts it at
  `/var/lib/jacarium/jacarium-files` now and at every boot. This needs
  `sudo`; every step that runs as root is one named command. A file that
  exists is never formatted. The same command with a bigger size grows the
  image later (`--size 40G`: the runner is stopped, the image unmounted,
  extended, checked and grown, mounted again); a smaller size is refused -
  to shrink, set up a new storage and `--migrate` to it.

Either way the files end up in a directory **below** the mount point
(`<dir>/jacarium-files`, owned by the runner's root, mode 0711), and the
runner is recreated with that directory at `/files` in place of the volume:
`Volume=<dir>/jacarium-files:/files:Z` in its unit under podman, `--mount
type=bind,...` under Docker. The choice is kept in the instance's config,
so `update`, `files on|off` and a later `deploy-to-host.sh` keep it; the
storage itself is set up on the server (it needs a terminal there, and
`sudo` for an image), not through `deploy-to-host.sh`.

*When the disk is not there, nothing is written anywhere else.* The
directory the runner is given exists only on the mounted file system, and
neither engine is allowed to make it: podman refuses a source that is
missing, and Docker gets `--mount`, which - unlike `-v` - does not create
it. So after a boot without the disk the runner does not start, the app
says "runner unavailable", `status` and `doctor` say which directory is
missing - and no file lands on the system disk in the meantime. Mount the
disk and run `jacarium-server start`. The image's mount unit is *wanted* by
`local-fs.target`: it is mounted before the engine starts, and a failure
does not stop the boot.

*Moving the files that exist* is never done unasked. Without `--migrate`
the command refuses to switch while there are files in the old place. With
it (and after a question; `--yes` answers it): the runner is stopped, which
ends the users' programs and terminals; the files are copied by the image's
own root with their numeric owners, modes, times and links; the copy is
compared with the original entry by entry - path, kind, mode, owner, group,
size and SHA-256 of every file; only when both are identical the runner is
started on the new place, and when it does not become healthy there it is
put back on the old one. The new place must be empty and big enough, or
nothing is copied. **The old volume is kept**, untouched: remove it yourself
when you are content (`docker volume rm jacarium-files`, or `podman volume
rm`). `backup` and `restore` follow the files to wherever they live.

*A Raspberry Pi with a USB SSD.* Format the disk as ext4 once - this erases
it, so look at `lsblk -f` first and take the right device where the example
says `/dev/sdX1` - mount it by its label with `nofail` (the Pi still boots
when the disk is unplugged; `x-systemd.before=docker.service` makes Docker
wait for the disk at boot, so the runner finds it - should the runner be
down after a boot all the same, `jacarium-server start` once the disk is
mounted), and hand the mount point to Jacarium:

```bash
lsblk -f                                             # which device is the SSD?
sudo mkfs.ext4 -L jacarium-files /dev/sdX1           # ERASES that partition
sudo mkdir -p /mnt/jacarium-files
echo 'LABEL=jacarium-files /mnt/jacarium-files ext4 defaults,nofail,nodev,nosuid,noatime,x-systemd.device-timeout=30s,x-systemd.before=docker.service 0 2' | sudo tee -a /etc/fstab
sudo systemctl daemon-reload && sudo mount /mnt/jacarium-files
jacarium-server files storage --path /mnt/jacarium-files --migrate
jacarium-server status                               # files: directory /mnt/jacarium-files/jacarium-files (ext4 on ...)
```

*A Raspberry Pi without a spare disk.* One command; pick a size the SD card
or system disk can spare (the command refuses one that would leave less
than 1 GB free):

```bash
jacarium-server files storage --size 20G --migrate
jacarium-server status
```

*Removing it again.* `uninstall`, with or without `--purge`, never removes a
Files storage of its own. A directory on your disk is yours to delete. For
an image: `sudo systemctl disable --now "$(systemd-escape -p --suffix=mount
/var/lib/jacarium/jacarium-files)"`, then remove that unit file from
`/etc/systemd/system` and the image file.

*A container that another tool manages* (compose, a unit of your own):
`files storage` does not change it. Mount the directory at `/files` in the
runner yourself - `Volume=/mnt/jacarium-files/jacarium-files:/files:Z` in
the unit, a bind mount with `create_host_path: false` in the compose file -
and make it with the owner of the runner's root.

*What this is not.* It is one limit for all users together, not a quota per
user. SELinux: podman labels the directory itself (`:Z`); Docker on an
SELinux host needs the label set by hand (`chcon -Rt container_file_t`).

*The questions users are asked* are the desktop app's: once per account
before anything in their folder runs or a terminal opens; the first run of
each code block, showing the code, the interpreter and the folder; and
every time for a document somebody shared with them. The answers are kept
on the server per account. Whose a document is, is **the server's
decision, not the page's**: it looks the document up in the account's
synced data and in the central server's share registry, so a page cannot
skip the question by claiming a shared document as its own. A document the
server has not received yet is asked about every time, and an "Always" only
counts while the code is still in the document as the server has it.

*Interpreters* are the ones the runner finds in its own image
(`JACARIUM_RUN_PATH`, by default `/usr/local/bin:/usr/bin:/bin`); Settings >
Interpreters lists them with a Rescan, and the runner runs nothing it did
not find itself. A language the image does not have is shown as not
available. Python packages are each user's own: `python3 -m venv ~/venv`
(pip included), or `python3 -m ensurepip --user` once and then `python3 -m
pip install --user <package>`; nothing can be installed for everybody at
run time (the image is read-only), and there is no compiler.

*The network.* On by default, because pip, git and curl need it - which
also means users' programs can call your LAN and the host. `Network=none`
in the runner's unit cuts it entirely (the socket still works).

*Limits.* Per user: 4 programs and 4 terminals at once, 256 processes, 15
minutes per program, capped output (`JACARIUM_RUN_MAX_RUNS`,
`JACARIUM_RUN_MAX_TERMINALS`, `JACARIUM_RUN_MAX_PROCESSES`,
`JACARIUM_RUN_TIMEOUT` in the runner's unit); files up to 16 MB in the
editor. For everybody together: the unit's `--pids-limit`, `--memory` and
`--cpus`. Disk: by default the users' files are a volume on the system
disk, with nothing between a user's `git clone` and a full disk - the disk
the app's database is on. `jacarium-server files storage` gives Files a
file system of their own (a disk, a partition, or a fixed-size image):
then the limit is that file system's size, it holds for everything -
terminals and programs that are already running included - and a full
Files storage leaves the app and the system alone. See "A disk of their own
for Files" below. That limit is for all users together: there is no quota
per user, and one user can still use up the room of the others. The Files
menu (the ☰ of the Files section) shows everyone how much their own folder
takes and how much room the storage has left.

*The runner's indicator.* The Run panel shows each user their own session
in the runner - Running, Stopped or Unavailable. A click on the state
opens its menu: Terminate and Restart while it is Running, Start while it
is Stopped. Terminate ends every program and terminal of that user and
nobody else's; Restart does the same and starts a fresh session. Both
ask first when something of theirs runs. Administrators see the runner's version, uptime and number
of sessions in Settings > Interpreters, read-only. Restarting the runner
itself is done on the server: `systemctl --user restart jacarium-runner`.

*Closing the browser ends nothing that is running.* A user's programs and
terminals belong to their session in the runner, not to a tab:

| What                                   | How long it lives                                                    |
|----------------------------------------|----------------------------------------------------------------------|
| a program (Run)                        | until it ends, at most 15 minutes (`JACARIUM_RUN_TIMEOUT`) - watched or not; its output is kept |
| a terminal, a tab connected            | until the user closes it                                             |
| a terminal, no tab connected           | as long as something happens in it; closed after 1 hour without any output or input (`JACARIUM_RUN_TERMINAL_IDLE`, seconds) |
| a session with nothing running         | ends after 15 minutes (`JACARIUM_RUNNER_IDLE`); the next use starts a new one |
| everything of a user, at sign-out      | stopped when the account's **last** browser signs out (or its last session is ended from the list, by the user or an administrator); always by "Sign out everywhere else", by disabling the account, by an administrator's password reset and by deleting it |

All three settings go into the runner's unit. "No tab connected" begins 30
seconds after the user's last tab went (`JACARIUM_RUN_DISCONNECT_GRACE` in
the app's unit), so a reload or a short network loss changes nothing. The
hour is counted from the terminal's last output or input, not from the
moment the tab closed: a long job that prints goes on overnight, a shell
somebody forgot is gone after an hour - and it says so in its last line.
While nobody is connected a terminal's output is not held back; the newest
part is kept, as always (the scrollback cap). When the user comes back - a
new tab, another browser, the same account - their terminals are there
with what they showed last, and the Run panel has the programs with their
output and how they ended. Stop in the Run panel or an administrator's
`systemctl --user restart jacarium-runner` end things early.

*Signing out ends them.* Closing a tab is not signing out; signing out is.
When a user signs out and no other browser is signed in to the account,
all of that user's programs and terminals are stopped - the same stop as
the Stop button, every process of the account's uid and nobody else's.
Still signed in on another browser, nothing is stopped: the work is the
account's, and the other browser is looking at it. "Sign out everywhere
else" (Settings > General) always stops them, although the browser it is
clicked in stays signed in: whoever does that no longer trusts one of the
other browsers, and what was started from it must not run on. Disabling an
account, an administrator resetting its password and deleting it stop them
too. Settings > General asks before signing out when something is running
and says so. Two things do not count as signing out: a web session that
merely expires (the limits above then apply), and `deploy-to-host.sh
reset-password`, which runs outside the app - restart the runner or use
Settings > Users if that account's work must end at once. Restarting the **app** container ends nothing in the
runner either; restarting or updating the **runner** ends everything.

*How the two containers talk.* A Unix socket on a volume only they share,
plus a secret the runner writes beside it at its first start; the runner
answers nobody else, and runs only for the account the app names. Browsers
never reach the runner: they talk to the app, which checks the session,
the CSRF header and - on the terminal's websocket - the page's origin.
API tokens of devices cannot use the feature; a browser session can.

*Why the runner's supervisor is the container's root.* Giving each account
a uid of its own needs `CAP_SETUID`/`CAP_SETGID`, plus `CAP_CHOWN` to hand
over a folder and `CAP_KILL` to end a user's processes; the unit grants
these four and drops the rest, and users' programs have none and can gain
none (`no_new_privs`). Under rootless podman this root is your own
unprivileged account on the host. With a rootful engine it is the host's
root with those four capabilities - prefer rootless.
`JACARIUM_RUNNER_ISOLATION=shared` (one uid for all users, no capabilities)
exists for a single-user instance and for tests: users are then kept apart
by the runner's path checks only, a terminal can read every folder, and the
app refuses to use such a runner unless `JACARIUM_RUNNER_ALLOW_SHARED=1`.

### What is stored where

Your documents, tasks, kanban boards, calendars and so on live in the
**browser's IndexedDB**, exactly as in the desktop app - per browser profile,
not on the server. Export/import them from Settings > General (Export /
Import Database) as usual. The `/data` volume (`DATA_DIR`, default
`~/.config/jacarium/server/data`) holds only what the server itself
needs:

| Path on the volume            | Contents                                                   |
|-------------------------------|------------------------------------------------------------|
| `accounts.sqlite`, `setup-code` | the accounts and sessions (sign-in); the one-time code of a fresh server |
| `users/<id>/`                 | one account's own files (its `.jacarium.env`, `.task/`, `.taskrc`, `.ssh/`, RAG index, calendar token, `reports/`) |
| `settings.env`                | the server-default settings every account inherits (administrators) - **secrets, keep private** |
| `.jacarium.env`        | without sign-in: Settings > Integrations / AI Providers (API keys, PAT...) - **secrets, keep private** |
| `reports/`                    | sosreports / must-gathers for Diagnostics (copy them here) |
| `certs/cert.pem`, `certs/key.pem` | TLS certificate (self-signed on first start)           |
| `.ssh/known_hosts`            | SSH host keys the workflow SSH node has accepted           |
| `.taskrc`, `.task/`           | Taskwarrior configuration and data                         |
| `.jacarium/vector_db/` | the RAG index                                              |

Back up the volume by copying the directory while the container is stopped
(`deploy/deploy-podman.sh stop`); the browser side is backed up with Export
Database. The settings file holds credentials in clear text - back it up
accordingly.

**Signed in to a home server, the identity is the account.** With accounts
(the browser deployment, or a desktop profile linked in Settings > General)
the Machine ID is `<username>@account-<id>`: the same in every browser and
linked desktop profile of the account, so what you share is owned by *you*,
not by one browser. The home server provides the central server itself
(below) and vouches for the account with a short-lived ticket (`POST
/api/auth/central-ticket`), so nothing is paired and nothing is stored on
the device: clearing a browser's site data and signing in again, a second
browser, or an unlinked and relinked desktop profile all come back as the
same identity, still owning their shared items, with the account's display
name (Settings > General > Account > Your name). The central server fans
one identity out to all of its connected devices.

**Switching accounts in one browser** is clean: signing out closes the
central-server socket, the reload drops every in-memory cache, and the
next account gets its own database, its own identity and its own
browser-local keys (the AI chat history, the Taskwarrior purge list,
custom grids and quizzes are per account - `key:<account id>`); presence
and chat show the new account, never the previous one. A desktop profile
belongs to one account: relinking it to another is refused (use Switch
Profile for a second account), so no data pours from one account into the
other.

Without an account the Machine ID shown in Settings > General is a local
identity only - `username@hostname` on the desktop, `browser-<8 random
hex>@<container hostname>` generated once per browser - and there are no
team features: the central server comes with the home server (below), and
items shared under such an identity by an earlier version keep naming it as
their owner until their owner signs in and shares them again.

### Diagnostics

There is no upload. Copy (or `scp`) each sosreport / must-gather directory
into `<DATA_DIR>/reports/` and press Refresh on the Diagnostics page: the
server only ever reads inside that directory (symlinks pointing out of it
are refused).

### Settings

Settings > Integrations and AI Providers work in the browser: the values are
written to the settings file on the volume and apply to the server right
away. Secrets are write-only - the server reports whether a key is stored,
never its value; leave a field blank to keep what is stored, type a new
value to replace it, or press Clear. The desktop app behaves the same way.

Settings opens from the Documents page's menu (the three lines next to the
page title) in the browser; the desktop app keeps its application menu
(Cmd/Ctrl+,).

**Whose settings.** With sign-in every account has its own settings file
(`users/<id>/.jacarium.env`) over the server defaults an administrator keeps
(`settings.env`, "Everyone" in the dialog, editable by administrators,
shown read-only to everyone else). The switch at the top of Integrations
and AI Providers chooses between **My account** and **Everyone**; each field
says where its value comes from (*your account*, *everyone*, *not set*).
Every save bumps a revision per key (`<file>.meta.json`); a save that
carries the revision it saw is refused with 409 when another device changed
the key since, so two devices never overwrite each other blindly. Saves
and the linked desktops' reads of the resolved settings are written to the
audit log (`accounts-audit.log`: who, when, which keys - never a value) and
rate-limited.

**A linked desktop running on the account.** The desktop app linked to this
server can run on the account's settings instead of its own file (Settings
> This device | My account, see DESKTOP.md "Settings on your devices"). It
fetches the account's resolved settings - secrets included - over
`GET /api/settings/effective?secrets=1`, a route that answers device tokens
only (a browser session gets 403), for the token's own account only, and
keeps them in the OS keychain. Revoking the device (Settings > General >
Account > devices) removes them from that computer on its next contact.
`/api/sync/status` carries `settingsRevision` so a linked desktop learns of
a change made in the browser without polling the settings routes.

### HTTPS

On first start the container writes a self-signed certificate to
`<DATA_DIR>/certs/` for `localhost` / `127.0.0.1` (add names with
`TLS_SAN="DNS:host,IP:1.2.3.4"`); the browser will ask you to accept it, or
import `cert.pem` as trusted. To use your own certificate, place `cert.pem`
and `key.pem` in that directory before starting (or set `TLS_CERT_FILE` /
`TLS_KEY_FILE` to mounted files).

### When the live connection is blocked

The Run panel's output, its terminals and the interactive SSH sessions
arrive over a live connection (Socket.IO: a WebSocket and, when that one
cannot be opened, long-polling over ordinary requests). When neither can be
made the Run panel says **Live connection blocked**: programs and terminals
still start on the server, but nothing they print reaches the page. Two
things cause it on a self-hosted server.

**The browser does not trust the certificate.** Accepting a browser's
warning for the page is not the same as trusting the certificate: Safari
does not apply that exception to WebSockets (its console says "WebSocket
connection ... failed: The certificate for this server is invalid"). The
page falls back to long-polling where it can, but the fix is to trust the
certificate's authority on each computer that uses the server - or to give
the server a certificate from an authority the computers already trust.

Which certificate: the console's own `cert.pem` (`<DATA_DIR>/certs/`) when
browsers reach the console directly; behind a reverse proxy, the proxy's
root. For Caddy with `tls internal` that is
`/data/caddy/pki/authorities/local/root.crt` in the proxy's container
(`docker exec caddy cat /data/caddy/pki/authorities/local/root.crt >
root.crt`), and a console deployed with `--proxy-ca-from` serves the same
file at `https://<name>/api/tls/root.crt`. Compare its fingerprint with the
server's before trusting it (`openssl x509 -in root.crt -noout -fingerprint
-sha256` on both sides), then:

- **macOS**: `sudo security add-trusted-cert -d -r trustRoot -k
  /Library/Keychains/System.keychain root.crt` (or open the file in
  Keychain Access, then Get Info > Trust > Always Trust). Restart the
  browser.
- **Windows** (an administrator's terminal): `certutil -addstore -f Root
  root.crt`. Firefox uses it when `security.enterprise_roots.enabled` is on.
- **Linux**: Debian / Ubuntu `sudo cp root.crt
  /usr/local/share/ca-certificates/console-root.crt && sudo
  update-ca-certificates`; Fedora / RHEL `sudo cp root.crt
  /etc/pki/ca-trust/source/anchors/ && sudo update-ca-trust`. Chrome and
  Firefox keep stores of their own: import it under Settings >
  Certificates > Authorities there.
- **iOS / iPadOS**: install the file as a profile, then turn it on under
  Settings > General > About > Certificate Trust Settings.

**A reverse proxy in front does not pass the browser's Host on.** The
server accepts a live connection only from its own origin. It knows that
origin from the request's `Host` - and a proxy may replace it (seen with
Caddy 2.11 and an HTTPS upstream, `reverse_proxy https://127.0.0.1:8443`:
the upstream's address arrives as `Host`). The console's log then says `https://<name>
is not an accepted origin` and answers `/socket.io/` with 400, while the
rest of the app works. A console from 4.8.0 on also accepts the names it
was deployed under - the names of its certificate (`TLS_SAN`, which the
deploy scripts set from `--name` and `--san`) and the origin of
`JACARIUM_PUBLIC_URL` - so such a proxy needs no change.

**Your own domain** (`https://jacarium.example.com` on your proxy) is such a
name only when the console is told about it:

- `--public-url https://jacarium.example.com` is what makes it work - of
  `jacarium-server install`, of `jacarium-server config` on an installation
  that exists (`jacarium-server config --public-url
  https://jacarium.example.com`; `update` and `adopt` take it too), and of
  `deploy-to-host.sh`. The URL is stored with the installation and handed
  to the container as `JACARIUM_PUBLIC_URL` - on every later run and
  update too, with no option, so a deployment made before this was added
  gets it at its next update. The console then listens on `127.0.0.1` only
  and the proxy, on the same machine, forwards to
  `https://127.0.0.1:<port>`; a container taken over with `adopt` keeps
  the port it was published on. `--no-public-url` undoes it. Without
  `--public-url` the domain must be among the certificate's names: `--san
  jacarium.example.com` (the console's own certificate is not what browsers
  see behind a proxy; the name is there so that the console knows it).
- A container you run yourself (`podman run`, a Quadlet unit, compose,
  `deploy-podman.sh`): set `JACARIUM_PUBLIC_URL=https://jacarium.example.com`
  in its environment (or as a line of `/data/sso.env`), or put the name in
  `TLS_SAN`.

`JACARIUM_PUBLIC_URL` is the origin exactly as the browser shows it (scheme,
name, and the port when it is not 443); the names of `TLS_SAN` count over
https on any port. It is the same setting single sign-on builds its redirect
URI from, and it has one meaning - the address people open - so one value
serves both; a value in the container's environment wins over the one in
`sso.env`, and the deploy says so when the two differ. `jacarium-server
status` and `doctor` say when a console behind a proxy was not told its
public URL.

With an older console, or a name the console was not told about, make the proxy pass
the Host on; in Caddy:

```
reverse_proxy https://127.0.0.1:8443 {
	header_up Host {host}
	...
}
```

### Team features: the central server comes with the home server

Shared documents, boards and workflows, presence, chat and the multiplayer
games go through the central server (`jacarium-central/`, Socket.IO +
Yjs), and that server **comes with the home server**: it runs inside the
console's container on loopback and the console's Caddy forwards
`/central/*` (prefix stripped) to it - one container, one address and one
certificate for the app and the team features, websockets included
(`https://pi.console/central`, the Socket.IO path `/central/socket.io`). A
proxy in front of the console (the Pi's own Caddy) needs no change:
everything is one origin.

**There is nothing to configure.** The app derives the URL (`<page
origin>/central` in a browser, from `GET /api/capabilities`; `<home server
URL>/central` on a linked desktop, from `GET /api/version`), and the central
server recognises a signed-in browser or a linked desktop through a ticket
the home server mints for its account (`POST /api/auth/central-ticket`:
HMAC-SHA256 over the account's identity `<username>@account-<id>`, ten
minutes, renewed before it runs out, never stored) with a key the two share
(`<DATA_DIR>/central/keys/account-ticket.key`, generated once on first
start, 0600). A ticket forged without the key is impossible and nothing has to be
reachable to check one. The ticket is the only way in: with the key set, the
central server pairs no devices (`POST /api/register` answers 403
`ACCOUNT_SIGN_IN_ONLY`). The identity teammates see is the account's - the
same in every browser and desktop profile of the account - with the
account's display name.

**Without an account there are no team features.** A signed-out browser
(or a `--auth-mode none` deployment) and a desktop profile that is not
linked to a home server have no central server: the pages say so calmly
("Link this profile to your home server (Settings > General > Home server)
to share documents with teammates" on the desktop, "Sign in to a home
server..." in a browser) instead of showing errors, and the games offer no
share links. Settings > General shows the read-only state of the team
features where the home server itself is described: in the **Home server**
section on the desktop (connected / connecting / version mismatch, the identity and the name teammates see), in the **Account**
section in a browser. The former Settings > Cloud Sync tab (a manual URL,
an enrollment secret, pairing, a certificate step) is gone, as is the
standalone central server: a deployment is the home server with its central
server behind it, and that is all the app knows.

The desktop reaches `/central` through the main process with the home
server's pinned certificate (no second pin); its renderer's WebSocket
handshake carries `Origin: file://`, which the console's cross-site guard
lets through for `/central/*` (no web page can send that origin) while a
foreign page's is refused.

For development the central server still runs on its own
(`jacarium-central/run.sh`, port 3000, no key: open pairing on loopback,
with a warning) - the Node tests drive it directly; the app itself talks to
it only through a home server.

Tests: `tests/central-account-ticket.test.mjs` (the ticket end to end
against the real console and central server: forged, expired, tampered and
mis-claimed tickets refused, the ownership rule, rate limits, the socket,
pairing closed on the deployed shape), `tests/account-central-identity.test.mjs`
(a browser against both servers behind a console-like proxy: no central
server without sign-in, the account identity, the derived URL, a shared
document, clearing site data, two accounts in one browser),
`tests/central-provided-url.test.mjs` (how the app derives the URL and the
reasons it shows when it has none), `tests/central-status-settings.test.mjs`
(the status in Settings > General and the hints) and
`tests/container-deploy.test.mjs` (the real containers: `/central` REST and
websockets through the console origin, the cross-site guard).

### Tests

`tests/container-deploy.test.mjs` builds the image, starts it with a
temporary volume and checks HTTPS, the app, settings with write-only
secrets, Diagnostics browsing (and traversal refusals), the Jira proxy
allowlist, the cross-site guard and the central server in
the container (`/central`, the keys on the volume, tickets, pairing closed,
the restart in place after a kill, `JACARIUM_CENTRAL=off`). It is part of
`tests/run-all.sh` and skips when no container engine is available.

## Deploying to another machine (e.g. Raspberry Pi)

`deploy/deploy-to-host.sh <user@host>` installs the browser Jacarium -
one container with the console and the central server - on another Linux
host over SSH and updates it in place with the same command. Nothing goes
through a registry: the image is built here (cached builds take seconds)
and sent over the SSH connection only when the host does not have that
exact image yet, as is the small target-side helper
(`deploy/jacarium-server`). The target needs SSH
key authentication and either **rootless podman** (Raspberry Pi OS Bookworm
has 4.3, Fedora has 5.x) or **Docker** with the user in the `docker` group;
podman is preferred when both exist (`--engine docker` to choose). 64-bit
only (the image is UBI 9: no 32-bit builds). Apple Silicon builds arm64
images, which is what a Pi 4/5 runs; for an x86_64 target the script builds
with `--platform linux/amd64`, or on the target (`--build-on-target`).

```bash
# first install (the central server runs behind the console; nothing to configure on the devices)
deploy/deploy-to-host.sh pi@192.168.0.50
# later: the same command updates what changed and restarts only that
deploy/deploy-to-host.sh pi@192.168.0.50
deploy/deploy-to-host.sh pi@192.168.0.50 status
deploy/deploy-to-host.sh pi@192.168.0.50 logs               # the container's log ([central] lines included)
deploy/deploy-to-host.sh pi@192.168.0.50 uninstall          # keeps the state; --purge removes it
```

**The name.** Clients use one name for the host, `pi.console` by default
(`--name`): it is in the certificate and in every URL the script prints -
`https://pi.console:8443` (the app) and `https://pi.console:8443/central`
(the central server behind it; nothing to enter anywhere). The sockets bind
to the host's LAN address (detected, `--address` to set; never 0.0.0.0), so
the name has to resolve to that address on each client: the script checks
from the machine it runs on and prints the fix when it does not -
`echo "192.168.0.50 pi.console" | sudo tee -a /etc/hosts` on macOS / Linux,
or an entry in the router's local DNS. The IP URLs work without it. Extra
names (e.g. `raspberrypi.local`) go in with `--san`. Changing the name, the
address or the names later regenerates the certificates (the script says
so: browsers must accept them again, the desktop app re-pins).

**Behind a reverse proxy on the target.** If the host already runs a
reverse proxy with its own certificates (e.g. a host-networked Caddy with
`tls internal` serving `https://pi.console`, names resolved by Pi-hole),
deploy with `--public-url https://pi.console`: the console is then published
on the target's loopback only (`127.0.0.1:8443`; the proxy forwards to
`https://127.0.0.1:8443` and is the only way in) and the printed URLs are
`https://pi.console` for the app and `https://pi.console/central` for the
central server behind it - the proxy needs no change for it, it is one
origin. The console's own certificate stays self-signed (only the proxy sees
it, with verification off on loopback). Socket.IO's origin check must see
the browser's origin: `--public-url` is what tells the console that origin
(the container gets it as `JACARIUM_PUBLIC_URL`), so your own domain works
- `--public-url https://jacarium.example.com` - even when the proxy replaces
the Host header (seen with Caddy 2.11 and an HTTPS upstream) and the domain
is in none of the certificate's names. A further name the proxy serves the
console under goes in `--san`; for a name the console was not told either
way the proxy must pass the Host header through
(see [When the live connection is blocked](#when-the-live-connection-is-blocked)).
A deployment made before the console was told its public URL gets it at the
next run of the script or `jacarium-server update`, from the stored setting.
Single sign-on reads the same variable for its redirect URI
(`<public URL>/api/auth/sso/callback`): leave `JACARIUM_PUBLIC_URL` out of
`sso.env`, or keep it the same.
WebSocket upgrades, the cross-site guard and long requests work through the
extra hop. Each computer must trust the proxy's certificate authority, not
only accept the browser's warning (the same section says how).
`--no-public-url` returns to publishing on the LAN address.

Add `--proxy-ca-from caddy` (the proxy's container name; `--proxy-ca-path`
when its root is not at Caddy's `/data/caddy/pki/authorities/local/root.crt`)
so the desktop app can pin the proxy's certificate **authority** instead of
its short-lived certificate: on every run the helper reads the root out of
that container (`docker exec caddy cat ...` - read-only, the proxy and its
configuration are never changed) into the console's data dir
(`<data>/tls/root.crt`), and the console serves it at `/api/tls/root.crt`
(no sign-in: a certificate is public). The setting is stored with the
deployment; `--no-proxy-ca` stops refreshing it. Without it the console
behind a proxy serves no root (404) and the desktop falls back to pinning
the proxy's leaf certificate, which Caddy renews every 12 hours - the
script says so. Without a proxy the console's own self-signed certificate
is what it serves there.

**Docker targets.** With Docker on the target (the Pi above runs Docker,
not podman), the script uses it when podman is absent (`--engine docker`
to insist). The user must be in the `docker` group (the script prints
`sudo usermod -aG docker <user>` otherwise and never uses sudo); images
go over SSH as a docker-archive; containers run with
`--restart unless-stopped` as `--user <uid>:0` so the state dirs stay the
user's; superseded images are removed with
`docker image prune --filter label=com.jacarium.image=…`, never
unfiltered.

**What stays on the target.** The container's `/data`
(`~/.config/jacarium/server/data`: settings env file, certificate,
`reports/`, known_hosts, the accounts, and under `central/` the central
server's client registry, encrypted Yjs snapshots, Yjs encryption key and
account-ticket key) - the same place the single-machine script uses - plus
the deployment's settings in `~/.config/jacarium/deploy-to-host.conf`, so
a plain re-run reuses them. The container runs as the target user (podman:
`UserNS=keep-id`; Docker: `--user <uid>:0`), so you can edit the env file
and drop sosreports into `reports/` as that user.

**Updates and rollback.** Each run compares image ids and sends nothing when
the target already has the image; the container is restarted only when its
image or its definition changed. After a restart the script waits for the
container's own health check (the console and the central server behind
it); if it never becomes healthy the previous image (kept as `:previous`,
exactly one; `:previous-<instance>` for a named instance, and a failed
update's image as `:failed` / `:failed-<instance>`) is put back and the run
reports the rollback. Afterwards the script removes what its own deploys
left behind and nothing else: this project's **untagged** images that no
container uses, and the tags this instance deployed earlier (it writes the
tag down in `~/.config/jacarium/deploy/`). An image under any other tag -
another instance's, one you built or tagged yourself on the same machine -
is never touched, and nothing is removed by force.

**Reboots.** With podman the container is a systemd user unit (a Quadlet
`.container` file under `~/.config/containers/systemd` on podman 4.4+, a
plain `podman run --replace` unit under `~/.config/systemd/user` on older
podman such as Bookworm's 4.3), enabled in `default.target`; the user must
linger (`sudo loginctl enable-linger <user>` - the script prints it, or
`--enable-linger` runs it when sudo needs no password). With Docker the
container runs with `--restart unless-stopped` and the docker service
brings it back (`sudo systemctl enable docker` if it is not enabled; the
script checks). Note that Docker publishes ports with its own iptables
rules, which bypass ufw - the container binds to the one LAN address only.
Reboot check: `sudo reboot` the target, then `deploy/deploy-to-host.sh
<user@host> status` should show the container healthy.

**Upgrading a 3.0.x or 3.1 target (two containers) to the one container.**
The same `deploy/deploy-to-host.sh <user@host>` does it and says so first.
When the server's Settings > About says a newer release is available (the
optional update check above), this is the command to run.
On the target the helper stops the `jacarium-central` container, **moves**
its state - `~/.config/jacarium/central/data` (client registry, encrypted
shared documents) and `~/.config/jacarium/central/keys` (the Yjs encryption
key and the account-ticket key) - into `~/.config/jacarium/server/data/central/`
(one rename each, nothing copied, nothing merged: a directory that exists
on both sides with content stops the run), rewrites the console's
definition without the shared network, starts the one container and waits
for its health check (console and central server). Only then are the old
container, its unit, the `jacarium` network and the `jacarium-central`
image removed; until then they are the rollback - if the new container does
not become healthy, the state is moved back, the console's previous
definition and image are restored and the central container is started
again, and the run reports it. Interrupted half-way, the next run resumes
(a directory already moved stays, one not moved yet is moved). Nothing on
the devices changes: shared documents, identities and accounts are the
same files, a signed-in browser and a linked desktop keep using
`/central` with their account. An enrollment secret stored by 3.0/3.1
(`central/keys/enrollment.secret`) has no reader any more - the central
server recognises signed-in users of the console by the account-ticket key
alone - so the deploy removes it once the container is up (and says so; a
later run finds nothing to do), and a device that was paired by hand without
an account has no team features any more - sign it in or link it. A 3.0.x desktop against a 3.1+ home server is told to update (protocol
2) and pauses synchronisation until it does. The old container's data
survives the upgrade in place, so there is no separate backup step; a copy
of `~/.config/jacarium/server/data/central/keys` somewhere safe is still a
good idea - shared documents are unreadable without the Yjs key.

`tests/deploy-to-host.test.mjs` (part of `tests/run-all.sh`) runs the script
against a throwaway podman target - the podman machine VM over its SSH port -
with its own instance name, port and state: a 3.1.0 two-container install
made with the scripts of tag v3.1.0 (an account shares a document there),
the upgrade to the one container with the central state moved and still in
use, an unchanged re-run that restarts nothing, an update with a changed
image that keeps the state, the certificate and the keys, a rollback from a
broken image (the migration's too), the unit surviving a simulated
restart, the central server restarted in place after a kill, and uninstall.
It skips when the VM is unavailable.
