#!/usr/bin/env bash
set -euo pipefail

revision="${1:-}"
stage="${2:-}"
if [[ ! "$revision" =~ ^[0-9a-f]{40}$ || ! -d "$stage" ]]; then
    echo "Expected a full Git commit SHA and staged repository" >&2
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

config_dir="$HOME/.config/mlebb"
if [[ ! -s "$config_dir/.env" || ! -r "$config_dir/.env" ]]; then
    echo "Expected a readable, non-empty $config_dir/.env" >&2
    exit 1
fi

docker info >/dev/null
systemd-analyze --user verify "$stage/deploy/rootless/mlebb.service"
image="mlebb:$revision"
docker build --pull --file "$stage/Dockerfile" --tag "$image" \
    --label "org.opencontainers.image.revision=$revision" "$stage"
docker run --rm --network none --entrypoint node "$image" --check /app/dist/index.js

unit_dir="$HOME/.config/systemd/user"
unit="$unit_dir/mlebb.service"
helper_dir="$HOME/.local/bin"
helper="$helper_dir/deploy-mlebb"
state="$HOME/.local/state/mlebb-deployment"
install -d -m 700 "$unit_dir" "$helper_dir" "$state"
backup="$(mktemp -d "$state/.rollback.XXXXXXXX")"
had_unit=0
had_helper=0
if [[ -f "$unit" ]]; then
    cp -p "$unit" "$backup/mlebb.service"
    had_unit=1
fi
if [[ -f "$helper" ]]; then
    cp -p "$helper" "$backup/deploy-mlebb"
    had_helper=1
fi
if previous_image="$(docker image inspect mlebb:latest --format '{{.Id}}' 2>/dev/null)"; then
    :
else
    previous_image=""
fi

rollback() {
    local status=$?
    local failed=0
    trap - EXIT
    if (( status != 0 )); then
        echo "Deployment failed; restoring the previous service and image." >&2
        if (( had_unit )); then
            install -m 644 "$backup/mlebb.service" "$unit" || failed=1
        else
            rm -f -- "$unit" || failed=1
        fi
        if (( had_helper )); then
            install -m 755 "$backup/deploy-mlebb" "$helper" || failed=1
        else
            rm -f -- "$helper" || failed=1
        fi
        systemctl --user daemon-reload || failed=1
        if [[ -n "$previous_image" && "$had_unit" == 1 ]]; then
            docker tag "$previous_image" mlebb:latest || failed=1
            systemctl --user enable mlebb.service || failed=1
            systemctl --user restart mlebb.service || failed=1
        else
            systemctl --user disable --now mlebb.service || failed=1
        fi
        if (( failed )); then
            echo "Rollback incomplete; manual inspection is required." >&2
        fi
    fi
    rm -rf -- "$backup"
    exit "$status"
}
trap rollback EXIT

install -m 644 "$stage/deploy/rootless/mlebb.service" "$unit"
install -m 755 "$stage/deploy/rootless/deploy-bootstrap.sh" "$helper"
systemctl --user daemon-reload
docker tag "$image" mlebb:latest
systemctl --user enable mlebb.service
if systemctl --user is-active --quiet mlebb.service; then
    systemctl --user restart mlebb.service
else
    systemctl --user start mlebb.service
fi
systemctl --user is-active --quiet mlebb.service

trap - EXIT
rm -rf -- "$backup"
echo "Deployed MLEBB revision $revision."
