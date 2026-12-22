# deploy/

What runs Jacarium on a server. The guide is [docs/SELF_HOSTING.md](../docs/SELF_HOSTING.md);
this page lists the files and has the steps for updating a `podman kube play` deployment.

| File | What it is |
|---|---|
| `jacarium-server` | the operator's command on the server: install, update, backup, restore, users, doctor, adopt ([Quick start](../docs/SELF_HOSTING.md#quick-start-jacarium-server)) |
| `jacarium.kube.files-run.yaml` | pod file for `podman kube play`: the app and the runner (Files and running code) |
| `compose.files-run.yaml` | the same pair for `podman compose` / `docker compose` |
| `jacarium-runner.container` | the runner as a Quadlet unit, beside your `jacarium.container` |
| `MIGRATE-ROOTLESS.md` | [moving a deployment that root runs to rootless podman](MIGRATE-ROOTLESS.md), step by step |
| `Containerfile` | the image |
| `entrypoint.sh` | what the container runs: the backend, the central server, Caddy |
| `Caddyfile` | Caddy inside the container: HTTPS in front of the backend and the central server |
| `deploy-podman.sh` | build the image and run it on this machine |
| `deploy-to-host.sh` | build it and deploy it to another machine over SSH (e.g. a Raspberry Pi) |
| `prune-images.sh` | remove old images that the deploy scripts left |

## Updating a `podman kube play` deployment

The pod file stays the definition: an update is a new image in it - in BOTH pods, the app and the runner, the
same one - and `podman kube play --replace`. Run everything as the account that plays the file (root for
rootful podman).

### With `jacarium-server`

Once - get the command, then tell it which container is the app and where its pod file is:

```bash
# from the next release on: the release's file, checked against SHA256SUMS.txt (docs/SELF_HOSTING.md, "Quick start")
# until then: the file published with this page (the development snapshot after 4.15.1)
curl -fsSLO https://raw.githubusercontent.com/jacarium/jacarium/main/deploy/jacarium-server
echo "62270bc59879d0b79ee68146d0ac3fc971790dd8c2ab620ba69ab2c8e7ec2873  jacarium-server" | sha256sum --check
#   must say "jacarium-server: OK"; a different sum means main has moved on: take the release's file instead
mkdir -p ~/.local/bin && install -m 755 jacarium-server ~/.local/bin/

jacarium-server doctor             # lists the app's container: <pod>-<container>, e.g. jacarium-jacarium
jacarium-server adopt --container jacarium-jacarium --external --kube /path/to/jacarium.yaml
```

Nothing is changed by that. It says under which instance name the container is registered (`jacarium` for
`jacarium-jacarium`); every later command takes `--instance <that name>`.

For each release:

```bash
jacarium-server update --instance jacarium --version X.Y.Z --dry-run     # the diff of the pod file and the commands
jacarium-server update --instance jacarium --version X.Y.Z
```

`update` pulls the image and verifies its signature when `cosign` is installed (it says so when it is not),
makes a backup of `/data` in `~/jacarium-backups` (the app is stopped for it), puts the image's digest into
every `image: quay.io/zerodayz/jacarium...` line of the pod file - a line edit: comments and everything else
stay, and the file as it was is kept as `<file>.bak-<the version before>` - plays the file with `--replace`, and
waits until the app and the runner are healthy and the app reports the new version. When they do not, the file
is put back and played again, and it says where to look. Without `--version` it takes the version of the
`jacarium-server` file itself. The backup does not hold the users' files (step 1 below does).
`jacarium-server status`, `backup`, `users` and `doctor` work for the pod too.

### By hand

1. **Back up.** Stop the pods, copy the data, start them again:

   ```bash
   podman kube down jacarium.yaml                       # the volumes and host directories stay
   podman volume export jacarium-data --output jacarium-data.tar      # a claim (named volume)
   podman volume export jacarium-files --output jacarium-files.tar    # the users' files, with Files on
   tar -C /root/.config/jacarium/server -czpf jacarium-data.tar.gz data   # a hostPath directory instead (as root: the owners are kept)
   podman kube play jacarium.yaml
   ```

2. **Find the release's digest**, from the verification itself (`X.Y.Z` is the version):

   ```bash
   cosign verify quay.io/zerodayz/jacarium:X.Y.Z \
     --certificate-identity https://github.com/jacarium/jacarium/.github/workflows/build.yml@refs/tags/vX.Y.Z \
     --certificate-oidc-issuer https://token.actions.githubusercontent.com \
     | jq -r '.[0].critical.image."docker-manifest-digest"'     # sha256:...
   ```

3. **Put it into BOTH pods**: `image: quay.io/zerodayz/jacarium@sha256:...` in the app and in the runner.
4. **Play it:** `podman kube play --replace jacarium.yaml`. Replacing the runner ends the users' running programs
   and terminals. When a systemd unit plays the file (`podman-kube@...service`, a `.kube` Quadlet), restart that
   unit instead: a play beside an active unit fails and leaves nothing running. `jacarium-server update` does so
   by itself.
5. **Check:** `podman ps` shows both containers `healthy`; `curl -sk https://<host>:8443/api/version` says the
   new version; Files, in the Documents sidebar, lists your folder.
6. **Going back:** the previous digest in both pods (or the `.bak-` file `jacarium-server` kept), then
   `podman kube play --replace` again. Restore the backup too when the data should be what it was before:
   `podman kube down`, `podman volume import jacarium-data jacarium-data.tar` (or unpack the directory), play.

*Why a digest and not `:latest`.* A digest names exactly one image, and it is what the release's signature
covers. With `:latest`, `podman kube play` tries to pull at every play: whichever image the tag names that day
is what starts - unverified, at a moment you did not choose - and the file no longer says which version runs
or which one to go back to.
