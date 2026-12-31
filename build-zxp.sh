#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")"

if (( $# )); then
    echo "Usage: $0 (builds a Windows x64 ZXP from this checkout)"
    [[ $# == 1 && $1 == --help ]]
    exit
fi

docker_cmd=(docker)
if ! docker info >/dev/null 2>&1; then docker_cmd=(sudo docker); fi
image=subtitlepilot-wine64
if ! "${docker_cmd[@]}" image inspect "$image" >/dev/null 2>&1; then
    "${docker_cmd[@]}" build --platform linux/amd64 -t "$image" - <<'DOCKERFILE'
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends wine64 && rm -rf /var/lib/apt/lists/*
DOCKERFILE
fi

./setup.sh
mkdir -p dist
work=$(mktemp -d "$PWD/dist/.zxp.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
version=$(python3 - <<'PY'
import re
import xml.etree.ElementTree as ET
version = ET.parse('plugin/CSXS/manifest.xml').getroot().attrib['ExtensionBundleVersion']
if not re.fullmatch(r'[0-9]+(?:\.[0-9]+){1,3}', version):
    raise SystemExit('Invalid ExtensionBundleVersion')
print(version)
PY
)

mkdir "$work/plugin"
shopt -s dotglob
for entry in plugin/*; do
    case ${entry##*/} in bin|bin.tmp|bin.old) continue ;; esac
    cp -a -- "$entry" "$work/plugin/"
done
cp -a -- dist/runtime-win-x64-b5454 "$work/plugin/bin"
curl -fLsS --retry 3 -o "$work/ZXPSignCmd.exe" \
    'https://raw.githubusercontent.com/Adobe-CEP/CEP-Resources/ab5e4e3e53a42fad08e1225a22a991bb1ffe73f6/ZXPSignCMD/4.1.3/x64/ZXPSignCmd.exe'
[[ $(git hash-object -- "$work/ZXPSignCmd.exe") == f5df2ed805e04a4d3c6adc722f602d4df6c762f7 ]] ||
    { echo 'Adobe signer checksum mismatch.' >&2; exit 1; }

password=$(cat /proc/sys/kernel/random/uuid)
"${docker_cmd[@]}" run --rm --platform linux/amd64 --network none --user "$(id -u):$(id -g)" \
    --mount "type=bind,src=$work,dst=/work" -w /work -e HOME=/work -e WINEDEBUG=-all \
    -e WINEDLLOVERRIDES='mscoree,mshtml=' "$image" sh -eu -c '
        sign() { /usr/lib/wine/wine64 ZXPSignCmd.exe "$@"; }
        sign -selfSignedCert ID Jakarta SubtitlePilot SubtitlePilot "$1" local.p12 -validityDays 1095
        sign -sign plugin package.zxp local.p12 "$1" &
        signer_pid=$!
        i=0
        while kill -0 "$signer_pid" 2>/dev/null; do
            case $((i % 4)) in
                0) frame="|" ;;
                1) frame="/" ;;
                2) frame="-" ;;
                3) frame="\\" ;;
            esac
            printf "\rSigning plugin and Windows runtime [%s]" "$frame" >&2
            i=$((i + 1))
            sleep 0.25
        done
        if wait "$signer_pid"; then
            printf "\rSigning plugin and Windows runtime [done]\n" >&2
        else
            status=$?
            printf "\rSigning plugin and Windows runtime [failed]\n" >&2
            exit "$status"
        fi
        sign -verify package.zxp -skipOnlineRevocationChecks
    ' sh "$password"

output="dist/SubtitlePilot-$version-local-$(date +%Y%m%d-%H%M%S%N)-win-x64.zxp"
mv -T -- "$work/package.zxp" "$output"
echo "Package: $PWD/$output"
