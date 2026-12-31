#!/usr/bin/env bash
set -euo pipefail

revision="${SSH_ORIGINAL_COMMAND:-}"
if [[ ! "$revision" =~ ^[0-9a-f]{40}$ ]]; then
    echo "Expected a full lowercase Git commit SHA as the SSH command" >&2
    exit 1
fi

uid="$(id -u)"
if [[ "$uid" == 0 ]]; then
    echo "Rootless deployment must not run as root" >&2
    exit 1
fi
export XDG_RUNTIME_DIR="/run/user/$uid"
export DBUS_SESSION_BUS_ADDRESS="unix:path=$XDG_RUNTIME_DIR/bus"
export DOCKER_HOST="unix://$XDG_RUNTIME_DIR/docker.sock"
unset DOCKER_CONTEXT

deployment="$HOME/.local/state/mlebb-deployment"
install -d -m 700 "$deployment"
exec 9>"$deployment/deploy.lock"
flock -x 9

stage="$(mktemp -d "$deployment/.incoming.XXXXXXXX")"
trap 'rm -rf -- "$stage"' EXIT
tar -xf - -C "$stage"
if [[ ! -f "$stage/Dockerfile" || ! -f "$stage/deploy/rootless/deploy.sh" ]]; then
    echo "Deployment archive is missing required files" >&2
    exit 1
fi

bash "$stage/deploy/rootless/deploy.sh" "$revision" "$stage"
