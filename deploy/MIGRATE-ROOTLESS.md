# Moving a rootful deployment to rootless podman

For a Jacarium that root runs with podman - `podman kube play` as root, data and users' files in host
directories - and that should run under an ordinary account instead. The address, the certificate, the
accounts, their documents and the users' files stay as they are. Other rootful shapes (named volumes, a
Quadlet unit, a compose file, an install by `jacarium-server` or `deploy-to-host.sh`) are at the
[end](#other-rootful-shapes).

*Why.* With Files and running code on, the runner's root under rootful podman is the host's root, and users'
programs run under the host's uids 20000 and up. Played by an ordinary account, the runner's root is that
account and the users' uids are in its subordinate range
([docs/SELF_HOSTING.md](../docs/SELF_HOSTING.md#files-and-running-code)).

*What the move is.* The numbers inside the containers stay: the app is uid 1001 with group 0, the runner is
uid 0, every account's folder belongs to its own uid (20000 and up, written in `files/.runner/uids.json`).
Only the host's numbers behind them change, so the two directories are packed with their numeric owners as
root and unpacked inside the new account's user namespace (`podman unshare`), which maps each number into
the account's subordinate range. Nothing is re-owned by hand. The app is down from step 2 until step 5;
users' running programs and terminals end.

It needs: podman with systemd (run here with podman 5.3), a published port of 1024 or above (8443 is), free space for the
archive and a second copy of the data, and the registry reachable from the new account (it has an image store
of its own, so the image is pulled once more).

## The values

Set these in root's shell AND in the new account's shell (steps 3 to 6); the first six are yours to change.

```bash
OLD_FILE=/root/jacarium.yaml                 # the pod file root plays today
OLD_BASE=/root/.config/jacarium/server       # the directory that holds data/ and files/
NEW_USER=jacarium                            # the account that will run it
APP=jacarium-jacarium                        # the app's container: <pod>-<container> (podman ps)
RUNNER=jacarium-runner-runner                # the runner's container
INSTANCE=jacarium                            # its name in jacarium-server, if root registered it (jacarium-server doctor)

NEW_HOME=$(getent passwd "$NEW_USER" | cut -d: -f6)    # empty until step 1 has made the account: set it again then
NEW_BASE=$NEW_HOME/jacarium                            # where data/ and files/ will be
NEW_FILE=$NEW_HOME/jacarium.yaml                       # the pod file from now on
UNIT="podman-kube@$(systemd-escape "$NEW_FILE").service"
```

## 1. The account (as root)

```bash
useradd -m "$NEW_USER"
grep "^$NEW_USER:" /etc/subuid /etc/subgid       # one line in each file, with 65536 ids or more
```

`useradd` writes those two lines on most systems. When nothing is printed, give the account a range that no
other line of the two files uses, then look again:

```bash
usermod --add-subuids 100000-165535 --add-subgids 100000-165535 "$NEW_USER"
```

Then (after the range: an account that already runs services keeps its old mapping until `podman system migrate`):

```bash
loginctl enable-linger "$NEW_USER"               # its services start at boot, without a login
```

The range is what the containers' uids 1 to 65536 become on the host. 65536 ids hold the app (1001) and the
users' uids of the default `JACARIUM_RUNNER_UID_BASE` (20000 to 59999). Check what is on disk - the highest
number must be below 65536:

```bash
find "$OLD_BASE/data" "$OLD_BASE/files" -printf '%U\n%G\n' | sort -n | tail -1
```

A higher number (a `JACARIUM_RUNNER_UID_BASE` you set in the pod file) needs a subordinate range that
reaches it; stop here and give the account one before going on.

## 2. Stop it and pack the data (as root)

```bash
jacarium-server backup --instance "$INSTANCE"    # optional: one more copy of /data, in jacarium-server's own format
podman kube down "$OLD_FILE"                     # both pods are stopped and removed; the directories stay
( umask 077; tar -C "$OLD_BASE" --numeric-owner -czpf /root/jacarium-rootful.tgz data files )
```

`tar` says "socket ignored" for the app's control socket; that is all it should say. (When a systemd unit of
root's plays the file, stop that instead of `podman kube down`:
`systemctl disable --now 'podman-kube@....service'`.)

**Root's registration in `jacarium-server`.** If root ran `jacarium-server adopt ... --external --kube`, root's
account holds `/root/.config/jacarium/deploy-to-host.$INSTANCE.conf` (the container's name, the pod file's
path, where the data is) and `/root/.config/jacarium/deploy/$APP.release`. While they are there,
`jacarium-server update` run as root plays the OLD file again, as root, on the old data and the same port.
Forget it:

```bash
jacarium-server uninstall --instance "$INSTANCE" --yes
```

It answers `Forgotten here.` and removes those two files, nothing else: for an installation it only
registered, `uninstall` stops no container and touches no data. `OLD_BASE` is often inside
`/root/.config/jacarium` too - do not remove that directory by hand.

Hand the archive and the pod file to the account. The archive holds every account's documents and the
server's keys, unencrypted: keep root's copy, it is the way back.

```bash
install -o "$NEW_USER" -g "$NEW_USER" -m 600 /root/jacarium-rootful.tgz "$NEW_HOME/jacarium-rootful.tgz"
install -o "$NEW_USER" -g "$NEW_USER" -m 600 "$OLD_FILE" "$NEW_FILE"
```

## 3. Unpack it as the new account

Everything from here to step 6 is done as the new account, in a real login session: `ssh $NEW_USER@<host>`,
or from root `machinectl shell $NEW_USER@` (the package `systemd-container`). Not `su` and not `sudo -u`:
they leave `XDG_RUNTIME_DIR` unset, and `systemctl --user` answers "Failed to connect to bus". Set the values
above again, then:

```bash
echo "$XDG_RUNTIME_DIR"; systemctl --user is-system-running     # /run/user/<uid>, and "running" (or "degraded")
podman unshare cat /proc/self/uid_map                           # a line "1 <start> 65536" below the first
```

(Only one line: the range of step 1 is not in use yet - `podman system migrate`, and look again.)

```bash
mkdir -p "$NEW_BASE" && cd "$NEW_BASE"
podman unshare tar --numeric-owner -xpzf "$NEW_HOME/jacarium-rootful.tgz"
podman unshare ls -lan "$NEW_BASE" "$NEW_BASE/files"
```

`tar` must end without a message ("Cannot change ownership" means a uid outside the range: step 1). The
listing, seen from inside the namespace, is what it was for root: `data` belongs to 1001 with group 0,
`files` to 0 with mode 0711, `files/.runner` to 0, and every account's folder to its own uid (20000, 20001,
...) with mode 0700. A plain `ls -ln` shows the host's side of it: your own uid for 0, and numbers of your
subordinate range for the rest.

## 4. The pod file

Two host directories and their two `bind-mount-options` annotations change; nothing else does - not the
port, not the names, not the image, not the `:Z`.

```bash
sed -i "s#$OLD_BASE#$NEW_BASE#g" "$NEW_FILE"
grep -n "$NEW_BASE" "$NEW_FILE"      # .../data twice and .../files twice (an annotation and a hostPath each), and comments
grep -c "$OLD_BASE" "$NEW_FILE"      # 0
```

## 5. Start it, and at every boot

```bash
podman pull "$(grep -m1 -o 'quay.io/zerodayz/jacarium[@:][A-Za-z0-9:._-]*' "$NEW_FILE")"    # the same image, into this account's store
systemctl --user enable --now "$UNIT"
podman ps        # after a minute: the app and the runner "healthy"
```

`podman-kube@.service` comes with podman: it plays the file (`podman kube play --replace`), `stop` takes both
pods down (`podman kube down`: the directories and the socket's volume stay), and with lingering on it starts
at boot. From now on the unit plays the file, so after editing it: `systemctl --user restart "$UNIT"`.
**Do not run `podman kube play --replace` by hand while the unit is active** - the unit takes its pods down
in the middle of it and nothing is left running (`systemctl --user start "$UNIT"` brings it back).

## 6. Check it works

```bash
podman ps --format '{{.Names}} {{.Status}}'                         # the app and the runner: (healthy)
curl -sk https://<the address>:8443/api/version                     # "app": the version as before
podman logs "$RUNNER" 2>&1 | tail -1                                # [runner] ready on ... isolation uid
ls -dZ "$NEW_BASE/data" "$NEW_BASE/files"                           # with SELinux: container_file_t on both
```

In the browser, at the address as before (the certificate is the one from before - it is in the data): sign
in with an account that existed; Files, in the Documents sidebar, lists that account's folder; change a file
and save it; run a file in the Run panel. With team features in use, open a team: the central server's data
moved with the rest.

Then the helper, as this account (the version this page comes with - [README.md](README.md) says where to
get it - which knows that a unit plays the file):

```bash
jacarium-server doctor
jacarium-server adopt --container "$APP" --external --kube "$NEW_FILE" --instance "$INSTANCE"
jacarium-server status --instance "$INSTANCE"                       # state: $NEW_BASE/data, pod file: $NEW_FILE
jacarium-server update --instance "$INSTANCE" --version <the version it runs> --dry-run
```

The dry run names `$NEW_FILE` (or says "Nothing to do" with that path) and, for the step that plays it,
`systemctl --user restart` of the unit. Updates are as in [README.md](README.md), run as this account.

## 7. Clean up (as root, once you are content)

```bash
podman volume rm <the socket's volume>           # podman volume ls: jacarium-runner-socket - root's old one, with the old secret
podman image rm <the image root ran>             # podman images
rm "$NEW_HOME/jacarium-rootful.tgz"              # the account's copy of the archive
```

Keep `/root/jacarium-rootful.tgz` somewhere that is not this machine. `$OLD_BASE/data` and `$OLD_BASE/files`
can go when you no longer want the way back below.

Backups from now on are made by the account, with the unit stopped - and inside its namespace, because the
users' folders are not readable otherwise:

```bash
systemctl --user stop "$UNIT"
podman unshare tar -C "$NEW_BASE" --numeric-owner -czpf "$NEW_HOME/jacarium-$(date +%Y%m%d).tgz" data files
systemctl --user start "$UNIT"
```

## Going back

Nothing of root's was changed, so until step 7 removed it the old deployment starts as it was at step 2 -
what was written after the move is not in it (it stays in `$NEW_BASE`):

```bash
systemctl --user disable --now "$UNIT"           # as the new account: both pods down
podman kube play "$OLD_FILE"                     # as root
jacarium-server adopt --container "$APP" --external --kube "$OLD_FILE"     # as root, if it was registered
```

With `$OLD_BASE` gone already: `tar -C "$OLD_BASE" --numeric-owner -xpzf /root/jacarium-rootful.tgz` as root
first.

## Other rootful shapes

The walk-through above was run end to end; of these, only the volume export and import. The idea is the same
in all of them: stop it as root, move the data with its numeric owners into the account's namespace, move the
definition to the account, check as in step 6.

- **Named volumes instead of host directories** (the claims `jacarium-data` and `jacarium-files` of
  `jacarium.kube.files-run.yaml`). As root, after `podman kube down`:
  `podman volume export jacarium-data --output /root/jacarium-data.tar`, and the same for `jacarium-files`.
  As the account: `podman volume create jacarium-data`, `podman volume import jacarium-data jacarium-data.tar`
  (it unpacks inside the account's namespace: the owners come out as with `podman unshare tar`; the mode of the
  volume's top directory does not, and the runner sets its own again), the same for `jacarium-files`. The pod file needs no change: steps 1, 5 and 6 as above. The socket's volume is not
  moved - a new one is made.
- **A Quadlet unit** (`/etc/containers/systemd/jacarium.container` and `jacarium-runner.container`). Stop
  both services as root, move the data as above (a `Volume=` that is a host directory: steps 2 to 4, the
  path in the `Volume=` lines; a named volume: export and import), move the two files to
  `~/.config/containers/systemd/` of the account, `systemctl daemon-reload` as root and
  `systemctl --user daemon-reload` as the account, then start `jacarium-runner` and `jacarium` there. Leave
  the unit's user mapping as it is: data moved this way belongs to the container's uid 1001. (The guide's own
  rootless unit has `UserNS=keep-id:uid=1001,gid=0` and `:Z,U` instead, where the data belongs to the account
  itself - do not add that line to data moved this way without re-owning it.)
- **A compose file** (`compose.files-run.yaml`, under rootful podman or Docker). `compose down` as root (not
  `down -v`), move the volumes - podman's with export and import; Docker's from
  `/var/lib/docker/volumes/<name>/_data` with `tar --numeric-owner -cpf` as root and `podman volume import`
  as the account - and run the same compose file as the account.
- **Installed by `jacarium-server install` or `deploy-to-host.sh`.** With podman these are rootless already
  (`install` refuses to run as root). The rootful case is rootful Docker: "Files and running code with
  Docker" in [docs/SELF_HOSTING.md](../docs/SELF_HOSTING.md#files-and-running-code) has the
  alternatives (rootless Docker, `userns-remap`) and what each does to data that exists.
