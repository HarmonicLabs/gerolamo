# Wave 3 handoff — fleet services to Proxmox (.161)

Waves 1–2 are done: preprod = VM 113 `192.168.1.190`, devnet = VM 114 `192.168.1.191`
(PVE `192.168.1.161`, root `Skipl1983!!`). Wave 3 is the 9 containers still on `.173`.

## How to build the target VMs (same recipe as 113/114)

- `qm create <id> --name … --cores … --memory … --ostype l26 --net0 virtio,bridge=vmbr0 \
  --scsihw virtio-scsi-single --serial0 socket --vga serial0 --onboot 1 --agent enabled=1 \
  --ciuser bakon --ipconfig0 ip=192.168.1.19X/24,gw=192.168.1.1 --nameserver 1.1.1.1 \
  --sshkeys /tmp/donhermes.pub --cpu host`
- `qm importdisk <id> /var/lib/vz/template/iso/debian-13-genericcloud-amd64.qcow2 nvme-fast --format qcow2`
  then `qm set --scsi0 nvme-fast:<id>/vm-<id>-disk-0.qcow2,discard=on,ssd=1`, `qm disk resize …`,
  `qm set --ide2 nvme-fast:cloudinit --boot order=scsi0`, `qm start`.
- **`--cpu host` matters**: the default `kvm64` lacks x86-64-v2, and Dingo (and possibly other
  images) abort without it.
- In the guest: `apt-get install -y docker.io docker-compose rsync`, `usermod -aG docker bakon`,
  `systemctl enable --now docker`. Cloud-init key is `~/.ssh/id_ed25519.pub`; copy the private key
  to each VM for rsync from `.173`.
- Free IPs observed: `.185`–`.196`. Suggested: `.192` fleet-bus, `.193` web-tools.

## What has to move (source host `.173`, user `don`)

| Container | Image | Ports | Data/config |
|---|---|---|---|
| `docker-agent-comms-1` | `agent-comms:latest` (local) | 8700 | volume `comms-data` |
| `don-mcp-services` | `don-mcp-services:latest` (local, 250 MB) | 8090 | mounts `/var/run/docker.sock` + `/proc` — only sees its own VM |
| `ringbridge` | `ringbridge-ringbridge` (local) | — | `/home/don/ringbridge/data`, compose at `/home/don/ringbridge` |
| `crw-crw-1` | `ghcr.io/us/crw:0.36.0` | 3000 | `/home/don/services/crw/config.docker.toml` + `CRW_*` env (LLM `http://host.docker.internal:8010/v1`) |
| `crw-searxng-1` | `searxng/searxng:2026.5.9-0cba32c15` | — | volume + `/home/don/services/crw/config/searxng/settings.yml` |
| `crw-lightpanda-1` | `lightpanda/browser:latest` | — | — |
| `tor1` / `tor2` | `peterdavehello/tor-socks-proxy:latest` | 9150→9050, 9151→9052 | `/home/don/services/tor/torrc`; both **unhealthy** |
| `chrome-tor` | `chromedp/headless-shell:latest` | 9222 | — |

Local images must travel with `docker save | gzip | ssh … docker load` (not in any registry).

## Procedure per VM

1. Stop the source containers (`docker stop <names>`), then `docker save` the local images and
   `rsync` the data/compose dirs (`/home/don/services`, `/home/don/ringbridge`, volume
   `comms-data` at `/var/lib/docker/volumes/comms-data/_data`).
2. Rewrite paths `/home/don` → `/home/bakon` in any compose file; recreate external networks the
   stack expects (e.g. `gerolamo-docker_default`).
3. Start, verify ports/health, then remove the containers and data from `.173`.

## Gotchas

- `crw` env points at `http://host.docker.internal:8010/v1` (vLLM on `.173`): add
  `--add-host host.docker.internal:host-gateway` or point it at `192.168.1.173`.
- The tor pair was already unhealthy on `.173` — check before assuming the move broke them.
- `don-mcp-services` mounts the docker socket: its fleet-wide container view shrinks when it has its
  own VM; decide whether it probes other hosts.
- `.173` keeps `/home/don/gerolamo/{soak,aot-bench,tiny-measure}` (~74 GB) — not part of wave 3.
