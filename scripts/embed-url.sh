#!/bin/sh
# Print the address of the local model server for a feeder that runs on the VPS host, as root (NEWS-554).
# The server has no published port on purpose (compose.embed.yaml), so the host reaches it at its container's own
# address, which changes when the container is made again. Prints nothing when it isn't running: the feeder then does
# without it.
id=$(docker ps -q --filter label=com.docker.compose.project=informed-news-embed --filter label=com.docker.compose.service=embed 2>/dev/null | head -n 1)
[ -n "$id" ] || exit 0
address=$(docker inspect -f '{{with index .NetworkSettings.Networks "informed-news-embed"}}{{.IPAddress}}{{end}}' "$id" 2>/dev/null) || exit 0
[ -n "$address" ] && echo "http://$address:8080"
exit 0
