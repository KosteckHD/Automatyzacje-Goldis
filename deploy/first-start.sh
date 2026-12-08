#!/usr/bin/env bash
set -Eeuo pipefail
set +x
cd "$(dirname "$0")/../.."
env_file="${1:?Usage: bash deploy/first-start.sh /etc/goldis/env.production}"
project="${2:-goldis}"
[[ "$project" =~ ^[a-z0-9][a-z0-9_-]*$ ]] || { echo INVALID_PROJECT >&2; exit 1; }
compose=(docker compose --project-name "$project" --env-file "$env_file" -f compose.yaml -f compose.production.yaml)
"${compose[@]}" config --quiet
# Refuse to reuse any previous Compose state, even stopped containers or unused volumes.
containers="$(docker ps -aq --filter "label=com.docker.compose.project=$project")"
volumes="$(docker volume ls -q --filter "label=com.docker.compose.project=$project")"
[[ -z "$containers" ]] || { echo PROJECT_CONTAINERS_ALREADY_EXIST >&2; exit 1; }
[[ -z "$volumes" ]] || { echo PROJECT_VOLUMES_ALREADY_EXIST >&2; exit 1; }
for volume in postgres_data redis_data worker_profile worker_staging export_data deletion_journal web_cache; do
  if docker volume inspect "${project}_${volume}" >/dev/null 2>&1; then echo PROJECT_VOLUME_ALREADY_EXISTS >&2; exit 1; fi
done
"${compose[@]}" up -d
